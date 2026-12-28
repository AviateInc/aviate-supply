import { z } from "zod";
import { AccessDenied, requirePermission } from "./auth/permissions";
import type { AccountSession, AuthDatabase } from "./auth/session";
import { db } from "./db";
import type { Product } from "./products";
import type { SandboxFulfillmentStatus } from "./sandbox-fulfillment";
import { sandboxPackagesSql, type SandboxPackage } from "./sandbox-packages";

type OrderSummary = {
    id: string;
    created_at: Date;
    subtotal_cents: string | number;
};

type OrderLine = {
    id: string;
    supplier: Product["supplier"];
    sku_snapshot: string;
    description_snapshot: string;
    uom_snapshot: string;
    quantity: number;
    unit_price_cents: number;
};

type SupplierJob = { supplier: Product["supplier"] };

type FulfillmentEvent = {
    event_id: string;
    supplier: Product["supplier"];
    status: SandboxFulfillmentStatus;
    reason: string | null;
    carrier: string | null;
    tracking_number: string | null;
    recorded_at: Date;
    actor: string;
};

export async function sandboxWorkspaceDatabase(
    session: AccountSession | null,
    database?: AuthDatabase,
) {
    requirePermission(session, "sandbox-orders:read");

    const connection = database ?? db();
    const actor = await connection.query(
        "SELECT id FROM app_users WHERE id=$1 AND disabled_at IS NULL AND email_verified=true",
        [session?.user.id],
    );

    if (!actor.rows.length) throw new AccessDenied();
    return connection;
}

export async function listSandboxOrders(
    session: AccountSession | null,
    search: string,
    requestedPage: number,
    database?: AuthDatabase,
) {
    const connection = await sandboxWorkspaceDatabase(session, database);
    const pageSize = 25;
    const page =
        Number.isSafeInteger(requestedPage) && requestedPage > 0
            ? Math.min(requestedPage, 10000)
            : 1;
    const query = search
        .replaceAll("\0", "")
        .trim()
        .slice(0, 100)
        .toLowerCase();

    const result = await connection.query<OrderSummary>(
        `SELECT o.id, o.created_at, o.subtotal_cents
         FROM orders o JOIN sandbox_order_details d ON d.order_id=o.id
         WHERE o.is_sandbox AND ($1 = '' OR starts_with(o.id::text, $1) OR EXISTS (
             SELECT 1 FROM order_items i WHERE i.order_id=o.id AND (
                 strpos(lower(i.sku_snapshot), $1)>0 OR
                 strpos(lower(i.description_snapshot), $1)>0 OR
                 strpos(lower(i.supplier), $1)>0
             )
         ))
         ORDER BY o.created_at DESC, o.id DESC LIMIT $2 OFFSET $3`,
        [query, pageSize + 1, (page - 1) * pageSize],
    );

    return {
        orders: result.rows.slice(0, pageSize),
        page,
        hasNext: page < 10000 && result.rows.length > pageSize,
    };
}

export async function getSandboxOrder(
    session: AccountSession | null,
    orderId: string,
    database?: AuthDatabase,
) {
    const connection = await sandboxWorkspaceDatabase(session, database);
    if (!z.uuid().safeParse(orderId).success) return null;

    const {
        rows: [order],
    } = await connection.query<OrderSummary>(
        `SELECT o.id, o.created_at, o.subtotal_cents
         FROM orders o JOIN sandbox_order_details d ON d.order_id=o.id
         WHERE o.id=$1 AND o.is_sandbox`,
        [orderId],
    );

    if (!order) return null;

    const [lines, jobs, history, packageRows] = await Promise.all([
        connection.query<OrderLine>(
            `SELECT id,supplier, sku_snapshot, description_snapshot, uom_snapshot, quantity, unit_price_cents
             FROM order_items WHERE order_id=$1 ORDER BY supplier, sku_snapshot`,
            [order.id],
        ),
        connection.query<SupplierJob>(
            `SELECT supplier FROM sandbox_fulfillment_jobs
             WHERE order_id=$1 ORDER BY supplier`,
            [order.id],
        ),
        connection.query<FulfillmentEvent>(
            `SELECT e.event_id, e.supplier, e.status, e.reason, e.carrier, e.tracking_number,
                    e.recorded_at, u.display_name AS actor
             FROM sandbox_fulfillment_events e JOIN app_users u ON u.id=e.actor_id
             WHERE e.order_id=$1 ORDER BY e.sequence DESC`,
            [order.id],
        ),
        connection.query<{ packages: SandboxPackage[] }>(
            sandboxPackagesSql("$1"),
            [order.id],
        ),
    ]);

    return {
        ...order,
        lines: lines.rows,
        jobs: jobs.rows.map((job) => {
            const events = history.rows.filter(
                (event) => event.supplier === job.supplier,
            );
            return {
                ...job,
                events,
                packages: packageRows.rows[0].packages.filter(
                    ({ supplier }) => supplier === job.supplier,
                ),
                status: events[0]?.status ?? ("queued" as const),
            };
        }),
    };
}
