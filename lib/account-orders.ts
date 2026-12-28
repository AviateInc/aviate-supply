import { z } from "zod";
import type { AccountSession, AuthDatabase } from "./auth/session";
import { db } from "./db";
import type { SandboxFulfillmentStatus } from "./sandbox-fulfillment";
import { sandboxPackagesSql, type SandboxPackage } from "./sandbox-packages";
import { staplesTestPackagesSql } from "./staples-test-fulfillment";

export const orderTimeZone = "America/Los_Angeles";
export const orderStatusLabels = {
    pending_approval: "Pending approval",
    accepted: "Accepted",
    fulfillment_pending: "Placed",
    cancelled: "Cancelled",
} as const;

type OrderStatus = keyof typeof orderStatusLabels;

export type AccountOrdersQuery = Partial<
    Record<"q" | "status" | "from" | "to" | "page", string | string[]>
>;

const validDate = z.iso.date().refine((date) => !date.startsWith("0000"));

type OrderSummary = {
    id: string;
    created_at: Date;
    subtotal_cents: string;
    status: OrderStatus;
};

type OrderReceipt = OrderSummary & {
    lines: {
        id: string;
        supplier: string;
        sku_snapshot: string;
        description_snapshot: string;
        uom_snapshot: string;
        quantity: number;
        unit_price_cents: number;
    }[];
};

type OrderDetail = OrderReceipt & {
    organization_id: string | null;
    packages: SandboxPackage[];
    staplesTestPackages: SandboxPackage[];
    shipments: {
        supplier: string;
        status: SandboxFulfillmentStatus | "queued";
        carrier: string | null;
        tracking_number: string | null;
    }[];
};

const ownedOrders = `FROM sandbox_order_details d
    JOIN orders o ON o.id=d.order_id
    JOIN app_users u ON u.id=d.user_id
    WHERE d.user_id=$1 AND o.is_sandbox AND u.disabled_at IS NULL AND u.email_verified`;
const savedLines = `COALESCE((SELECT jsonb_agg(line ORDER BY line.supplier,line.sku_snapshot,line.id) FROM (
    SELECT id,supplier,sku_snapshot,description_snapshot,uom_snapshot,quantity,unit_price_cents
    FROM order_items WHERE order_id=o.id
) line),'[]')`;

export async function getAccountOrderReceipt(
    session: AccountSession,
    orderId: string,
    database: Pick<AuthDatabase, "query"> = db(),
) {
    if (!z.uuid().safeParse(orderId).success) return null;

    const {
        rows: [order],
    } = await database.query<OrderReceipt>(
        `SELECT o.id,o.created_at,o.subtotal_cents,o.status,${savedLines} AS lines ${ownedOrders} AND o.id=$2`,
        [session.user.id, orderId],
    );

    return order ?? null;
}

export async function recentAccountOrders(
    session: AccountSession,
    database: Pick<AuthDatabase, "query"> = db(),
) {
    return (
        await database.query<OrderSummary>(
            `SELECT o.id,o.created_at,o.subtotal_cents,o.status ${ownedOrders}
         ORDER BY o.created_at DESC,o.id DESC LIMIT 4`,
            [session.user.id],
        )
    ).rows;
}

export async function openAccountShipments(
    session: AccountSession,
    database: Pick<AuthDatabase, "query"> = db(),
) {
    return (
        await database.query<{
            orderId: string;
            supplier: string;
            carrier: string;
            tracking: string;
            shippedAt: Date;
        }>(
            `WITH owned AS (SELECT o.id ${ownedOrders} AND o.status <> 'cancelled')
         SELECT active.order_id AS "orderId",active.supplier,active.carrier,active.tracking_number AS tracking,
                active.shipped_at AS "shippedAt" FROM (
            SELECT p.order_id,p.supplier,p.carrier,p.tracking_number,p.shipped_at
            FROM owned o JOIN sandbox_fulfillment_packages p ON p.order_id=o.id WHERE p.delivered_at IS NULL
            UNION ALL
            SELECT j.order_id,j.supplier,e.carrier,e.tracking_number,e.recorded_at AS shipped_at
            FROM owned o JOIN sandbox_fulfillment_jobs j ON j.order_id=o.id
            JOIN LATERAL (SELECT status,carrier,tracking_number,recorded_at FROM sandbox_fulfillment_events
                          WHERE order_id=j.order_id AND supplier=j.supplier ORDER BY sequence DESC LIMIT 1) e ON true
            WHERE e.status='shipped' AND NOT EXISTS (SELECT 1 FROM sandbox_fulfillment_packages p
                                                     WHERE p.order_id=j.order_id AND p.supplier=j.supplier)
         ) active ORDER BY active.shipped_at DESC,active.order_id,active.supplier,active.carrier,active.tracking_number LIMIT 4`,
            [session.user.id],
        )
    ).rows;
}

export async function listAccountOrders(
    session: AccountSession,
    input: AccountOrdersQuery,
    database: Pick<AuthDatabase, "query"> = db(),
) {
    const pageSize = 25;
    const requestedPage =
        typeof input.page === "string" ? Number(input.page) : 1;
    const page =
        Number.isSafeInteger(requestedPage) && requestedPage > 0
            ? Math.min(requestedPage, 10_000)
            : 1;
    const query =
        typeof input.q === "string"
            ? input.q.replaceAll("\0", "").trim().slice(0, 100)
            : "";
    const status =
        typeof input.status === "string" &&
        Object.hasOwn(orderStatusLabels, input.status)
            ? input.status
            : "";
    const from = validDate.safeParse(input.from).data ?? "";
    const to = validDate.safeParse(input.to).data ?? "";
    const filters = { query, status, from, to };
    const error =
        (input.from && !from) || (input.to && !to)
            ? "Enter valid start and end dates."
            : from && to && from > to
              ? "The start date must be on or before the end date."
              : input.status && !status
                ? "Select a valid order status."
                : null;

    if (error) return { orders: [], filters, page, hasNext: false, error };

    const { rows } = await database.query<OrderSummary>(
        `SELECT o.id,o.created_at,o.subtotal_cents,o.status ${ownedOrders}
         AND ($5::text IS NULL OR o.status=$5)
         AND ($6::date IS NULL OR o.created_at >= ($6::date::timestamp AT TIME ZONE '${orderTimeZone}'))
         AND ($7::date IS NULL OR o.created_at < (($7::date + 1)::timestamp AT TIME ZONE '${orderTimeZone}'))
         AND ($2='' OR starts_with(o.id::text,lower($2)) OR EXISTS (
             SELECT 1 FROM order_items i WHERE i.order_id=o.id AND (
                 strpos(lower(i.sku_snapshot),lower($2))>0 OR strpos(lower(i.description_snapshot),lower($2))>0 OR
                 strpos(lower(i.supplier),lower($2))>0
             )
         )) ORDER BY o.created_at DESC,o.id DESC LIMIT $3 OFFSET $4`,
        [
            session.user.id,
            query,
            pageSize + 1,
            (page - 1) * pageSize,
            status || null,
            from || null,
            to || null,
        ],
    );

    return {
        orders: rows.slice(0, pageSize),
        filters,
        page,
        hasNext: page < 10_000 && rows.length > pageSize,
        error,
    };
}

export async function getAccountOrder(
    session: AccountSession,
    orderId: string,
    database: Pick<AuthDatabase, "query"> = db(),
) {
    if (!z.uuid().safeParse(orderId).success) return null;
    const {
        rows: [order],
    } = await database.query<OrderDetail>(
        `WITH owned_order AS (
            SELECT o.id,o.created_at,o.subtotal_cents,o.status,o.organization_id ${ownedOrders} AND o.id=$2
         ) SELECT o.*, (${sandboxPackagesSql("o.id")}) AS packages,
             (${staplesTestPackagesSql}) AS "staplesTestPackages",
             ${savedLines} AS lines,
             COALESCE((SELECT jsonb_agg(shipment ORDER BY shipment.supplier) FROM (
                 SELECT j.supplier,COALESCE(e.status,'queued') AS status,e.carrier,e.tracking_number
                 FROM sandbox_fulfillment_jobs j LEFT JOIN LATERAL (
                     SELECT status,carrier,tracking_number FROM sandbox_fulfillment_events
                     WHERE order_id=j.order_id AND supplier=j.supplier ORDER BY sequence DESC LIMIT 1
                 ) e ON true WHERE j.order_id=o.id
             ) shipment),'[]') AS shipments
         FROM owned_order o`,
        [session.user.id, orderId],
    );

    return order ?? null;
}
