import { z } from "zod";
import type { AccountSession, AuthDatabase } from "./auth/session";
import { sandboxWorkspaceDatabase } from "./sandbox-order-workspace";

export const staplesReconciliationPath = "/admin/staples-reconciliation";
export const staplesStalledMinutes = 15;
const pageSize = 25;

type Attempt = {
    orderId: string;
    payloadId: string;
    status: "sending" | "received" | "needs_review";
    submittedAt: Date;
    stalled: boolean;
    shipmentDiscrepancy: boolean;
};
type Line = {
    number: number;
    sku: string;
    uom: string;
    ordered: number;
    confirmed: number;
    shipped: number;
};
type Confirmation = {
    reference: string;
    payloadId: string;
    noticeAt: string;
    receivedAt: string;
    items: {
        line: number;
        quantity: number;
        estimatedShipAt: string | null;
        estimatedDeliveryAt: string | null;
    }[];
};
type Shipment = {
    reference: string;
    payloadId: string;
    carrier: string;
    tracking: string;
    shippedAt: string;
    items: { line: number; quantity: number }[];
};

const attemptFields = `p.order_id AS "orderId", p.payload_id AS "payloadId",
    p.status, p.submitted_at AS "submittedAt",
    (p.status='sending' AND p.submitted_at<=now()-interval '${staplesStalledMinutes} minutes') AS stalled,
    EXISTS (
        SELECT 1 FROM staples_test_shipments s
        JOIN staples_test_shipment_items si ON si.shipment_id=s.id
        LEFT JOIN staples_test_confirmation_items ci ON ci.order_item_id=si.order_item_id
        WHERE s.order_id=p.order_id
        GROUP BY si.order_item_id,ci.confirmed_quantity
        HAVING SUM(si.quantity)>COALESCE(ci.confirmed_quantity,0)
    ) AS "shipmentDiscrepancy"`;

export function staplesReviewReasons(attempt: Attempt) {
    return [
        attempt.status === "needs_review"
            ? "PO response needs reconciliation"
            : "",
        attempt.stalled ? "Send still unresolved" : "",
        attempt.shipmentDiscrepancy
            ? "Shipped quantity exceeds recorded confirmation"
            : "",
    ].filter(Boolean);
}

export async function listStaplesAttempts(
    session: AccountSession | null,
    input: { search: string; reviewOnly: boolean; requestedPage: number },
    database?: AuthDatabase,
) {
    const connection = await sandboxWorkspaceDatabase(session, database);
    const search = input.search
        .replaceAll("\0", "")
        .trim()
        .slice(0, 100)
        .toLowerCase();
    const page =
        Number.isSafeInteger(input.requestedPage) && input.requestedPage > 0
            ? Math.min(input.requestedPage, 10_000)
            : 1;
    const { rows } = await connection.query<Attempt>(
        `WITH attempts AS (
            SELECT ${attemptFields}
            FROM staples_test_purchase_orders p JOIN orders o ON o.id=p.order_id
            WHERE o.is_sandbox AND (
                $1='' OR starts_with(p.order_id::text,$1) OR starts_with(p.payload_id::text,$1)
                OR EXISTS (
                    SELECT 1 FROM staples_test_confirmations c WHERE c.order_id=p.order_id
                    AND (strpos(lower(c.confirmation_id),$1)>0 OR strpos(lower(c.payload_id),$1)>0)
                ) OR EXISTS (
                    SELECT 1 FROM staples_test_shipments s WHERE s.order_id=p.order_id
                    AND (strpos(lower(s.shipment_id),$1)>0 OR strpos(lower(s.payload_id),$1)>0 OR strpos(lower(s.tracking_number),$1)>0)
                )
            )
        )
        SELECT * FROM attempts WHERE NOT $2::boolean OR status='needs_review' OR stalled OR "shipmentDiscrepancy"
        ORDER BY "submittedAt" DESC,"orderId" DESC LIMIT $3 OFFSET $4`,
        [search, input.reviewOnly, pageSize + 1, (page - 1) * pageSize],
    );
    return {
        search,
        page,
        attempts: rows.slice(0, pageSize),
        hasNext: page < 10_000 && rows.length > pageSize,
    };
}

export async function getStaplesAttempt(
    session: AccountSession | null,
    orderId: string,
    database?: AuthDatabase,
) {
    const connection = await sandboxWorkspaceDatabase(session, database);
    if (!z.uuid().safeParse(orderId).success) return null;
    const {
        rows: [attempt],
    } = await connection.query<
        Attempt & {
            lines: Line[];
            confirmations: Confirmation[];
            shipments: Shipment[];
        }
    >(
        `WITH selected AS (
            SELECT p.* FROM staples_test_purchase_orders p JOIN orders o ON o.id=p.order_id
            WHERE p.order_id=$1 AND o.is_sandbox
        ), po_lines AS (
            SELECT line->>'id' AS id,number::int AS number,line->>'sku' AS sku,
                   line->>'uom' AS uom,(line->>'quantity')::int AS ordered
            FROM selected p CROSS JOIN LATERAL jsonb_array_elements(p.lines)
                WITH ORDINALITY AS entries(line,number)
        ), shipped AS (
            SELECT si.order_item_id,SUM(si.quantity) AS quantity
            FROM selected p JOIN staples_test_shipments s ON s.order_id=p.order_id
            JOIN staples_test_shipment_items si ON si.shipment_id=s.id
            GROUP BY si.order_item_id
        )
        SELECT ${attemptFields},
            COALESCE((SELECT jsonb_agg(jsonb_build_object(
                'number',l.number,'sku',l.sku,'uom',l.uom,'ordered',l.ordered,
                'confirmed',COALESCE(ci.confirmed_quantity,0),'shipped',COALESCE(s.quantity,0)
            ) ORDER BY l.number) FROM po_lines l
                LEFT JOIN staples_test_confirmation_items ci ON ci.order_item_id=l.id::uuid
                LEFT JOIN shipped s ON s.order_item_id=l.id::uuid),'[]') AS lines,
            COALESCE((SELECT jsonb_agg(jsonb_build_object(
                'reference',c.confirmation_id,'payloadId',c.payload_id,
                'noticeAt',c.notice_at,'receivedAt',c.received_at,
                'items',(SELECT jsonb_agg(jsonb_build_object(
                    'line',l.number,'quantity',ci.confirmed_quantity,
                    'estimatedShipAt',ci.estimated_ship_at,'estimatedDeliveryAt',ci.estimated_delivery_at
                ) ORDER BY l.number)
                FROM staples_test_confirmation_items ci JOIN po_lines l ON l.id::uuid=ci.order_item_id
                WHERE ci.confirmation_id=c.id)
            ) ORDER BY c.received_at,c.confirmation_id)
                FROM staples_test_confirmations c WHERE c.order_id=p.order_id),'[]') AS confirmations,
            COALESCE((SELECT jsonb_agg(jsonb_build_object(
                'reference',s.shipment_id,'payloadId',s.payload_id,'carrier',s.carrier,
                'tracking',s.tracking_number,'shippedAt',s.shipped_at,
                'items',(SELECT jsonb_agg(jsonb_build_object('line',l.number,'quantity',si.quantity) ORDER BY l.number)
                FROM staples_test_shipment_items si JOIN po_lines l ON l.id::uuid=si.order_item_id
                WHERE si.shipment_id=s.id)
            ) ORDER BY s.shipped_at,s.shipment_id)
                FROM staples_test_shipments s WHERE s.order_id=p.order_id),'[]') AS shipments
        FROM selected p`,
        [orderId],
    );
    return attempt ?? null;
}
