import { z } from "zod";
import type { AccountSession, AuthDatabase } from "./auth/session";
import { db } from "./db";
import type { SandboxFulfillmentStatus } from "./sandbox-fulfillment";

type OrderSummary = {
    id: string;
    created_at: Date;
    subtotal_cents: string;
    status: string;
};
type OrderDetail = OrderSummary & {
    lines: {
        id: string;
        supplier: string;
        sku_snapshot: string;
        description_snapshot: string;
        uom_snapshot: string;
        quantity: number;
        unit_price_cents: number;
    }[];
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

export async function listAccountOrders(
    session: AccountSession,
    search: string,
    requestedPage: number,
    database: Pick<AuthDatabase, "query"> = db(),
) {
    const pageSize = 25;
    const page =
        Number.isSafeInteger(requestedPage) && requestedPage > 0
            ? Math.min(requestedPage, 10_000)
            : 1;
    const query = search.replaceAll("\0", "").trim().slice(0, 100);
    const { rows } = await database.query<OrderSummary>(
        `SELECT o.id,o.created_at,o.subtotal_cents,o.status ${ownedOrders}
         AND ($2='' OR starts_with(o.id::text,lower($2)) OR EXISTS (
             SELECT 1 FROM order_items i WHERE i.order_id=o.id AND (
                 strpos(lower(i.sku_snapshot),lower($2))>0 OR strpos(lower(i.description_snapshot),lower($2))>0 OR
                 strpos(lower(i.supplier),lower($2))>0
             )
         )) ORDER BY o.created_at DESC,o.id DESC LIMIT $3 OFFSET $4`,
        [session.user.id, query, pageSize + 1, (page - 1) * pageSize],
    );
    return {
        orders: rows.slice(0, pageSize),
        query,
        page,
        hasNext: page < 10_000 && rows.length > pageSize,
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
            SELECT o.id,o.created_at,o.subtotal_cents,o.status ${ownedOrders} AND o.id=$2
         ) SELECT o.*,
             COALESCE((SELECT jsonb_agg(line ORDER BY line.supplier,line.sku_snapshot,line.id) FROM (
                 SELECT id,supplier,sku_snapshot,description_snapshot,uom_snapshot,quantity,unit_price_cents
                 FROM order_items WHERE order_id=o.id
             ) line),'[]') AS lines,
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
