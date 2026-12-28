import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { requirePermission } from "./auth/permissions";
import type { AccountSession, AuthDatabase } from "./auth/session";
import { db } from "./db";
import { lockSandboxFulfillmentJob } from "./sandbox-fulfillment";
import {
    parseStaplesTestConfirmation,
    parseStaplesTestNotice,
    staplesTestOrderXml,
    staplesTestPoReceived,
    type StaplesTestCredentials,
    type StaplesTestLine,
} from "./staples-cxml";

type Status = "sending" | "received" | "needs_review";
type TestTransport = (xml: string) => Promise<{ ok: boolean; xml: string }>;
export type StaplesTestDispatchOptions = {
    credentials: StaplesTestCredentials;
    units: ReadonlyMap<string, string>;
    classifications: ReadonlyMap<string, string>;
    transport: TestTransport;
};

export async function sendStaplesTestPurchaseOrder(
    session: AccountSession,
    orderId: string,
    options: StaplesTestDispatchOptions,
    database?: AuthDatabase,
    leaseToken?: string,
) {
    requirePermission(session, "sandbox-orders:fulfill");
    orderId = z.uuid().parse(orderId).toLowerCase();
    const connection = database ?? db();
    const client = await connection.connect();
    let xml: string;
    const payloadId = randomUUID();
    try {
        await client.query("BEGIN");
        await lockSandboxFulfillmentJob(
            client,
            session.user.id,
            orderId,
            "Staples",
        );
        if (leaseToken) {
            const owned = await client.query(
                `SELECT order_id FROM staples_test_dispatch_jobs
                 WHERE order_id=$1 AND status='running' AND lease_token=$2
                   AND lease_until>clock_timestamp() FOR UPDATE`,
                [orderId, leaseToken],
            );
            if (!owned.rows.length)
                throw new Error("Staples test dispatch lease expired");
        }
        const existing = await client.query<{
            status: Status;
            payload_id: string;
        }>(
            "SELECT status,payload_id FROM staples_test_purchase_orders WHERE order_id=$1",
            [orderId],
        );
        if (existing.rows[0]) {
            await client.query("COMMIT");
            return {
                status: existing.rows[0].status,
                payloadId: existing.rows[0].payload_id,
                replayed: true,
            };
        }
        const {
            rows: [order],
        } = await client.query<{
            date: Date;
            shipping: unknown;
            billing: unknown;
        }>(
            `SELECT o.created_at AS date,d.shipping_snapshot AS shipping,d.billing_snapshot AS billing
             FROM orders o JOIN sandbox_order_details d ON d.order_id=o.id
             WHERE o.id=$1 AND o.is_sandbox AND o.currency='USD'
               AND o.status IN ('accepted','fulfillment_pending') FOR UPDATE OF o`,
            [orderId],
        );
        const { rows: items } = await client.query<
            Omit<StaplesTestLine, "unspsc">
        >(
            `SELECT id,sku_snapshot AS sku,description_snapshot AS description,uom_snapshot AS uom,
                    quantity,unit_price_cents AS "unitCents"
             FROM order_items WHERE order_id=$1 AND supplier='Staples' ORDER BY id`,
            [orderId],
        );
        if (!order || !items.length || items.length > 100)
            throw new Error(
                "Order is ineligible for the Staples test purchase order",
            );
        const lines = items.map((item) => {
            const uom = options.units.get(item.uom);
            const unspsc = options.classifications.get(item.sku);
            if (!uom || !/^[A-Z0-9]{1,8}$/.test(uom))
                throw new Error("Missing Staples test unit mapping");
            if (!unspsc || !/^\d{8}$/.test(unspsc))
                throw new Error("Missing Staples test classification mapping");
            return { ...item, uom, unspsc };
        });
        xml = staplesTestOrderXml(
            { ...order, id: orderId, payloadId, lines },
            options.credentials,
        );
        // Record the attempt before sending. A lost reply could mean the PO was received.
        await client.query(
            `INSERT INTO staples_test_purchase_orders(order_id,payload_id,status,lines)
             VALUES ($1,$2,'sending',$3)`,
            [orderId, payloadId, JSON.stringify(lines)],
        );
        await client.query("COMMIT");
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }

    let status: Status = "needs_review";
    try {
        const response = await options.transport(xml);
        if (response.ok && staplesTestPoReceived(response.xml))
            status = "received";
    } catch {
        // Leave the attempt available for reconciliation without storing raw XML or secrets.
    }
    await connection.query(
        "UPDATE staples_test_purchase_orders SET status=$2 WHERE order_id=$1",
        [orderId, status],
    );
    return { status, payloadId, replayed: false };
}

export async function receiveStaplesTestOrderConfirmation(
    xml: string,
    credentials: StaplesTestCredentials,
    database?: AuthDatabase,
) {
    const document = parseStaplesTestConfirmation(xml, credentials);
    const hash = createHash("sha256")
        .update(JSON.stringify(document))
        .digest("hex");
    const client = await (database ?? db()).connect();
    try {
        await client.query("BEGIN");
        const {
            rows: [po],
        } = await client.query<{ lines: StaplesTestLine[] }>(
            `SELECT p.lines FROM staples_test_purchase_orders p
             JOIN orders o ON o.id=p.order_id
             WHERE p.order_id=$1 AND p.payload_id=$2 AND p.status='received'
               AND o.is_sandbox AND o.status<>'cancelled' FOR UPDATE OF p,o`,
            [document.orderId, document.poPayloadId],
        );
        if (!po)
            throw new Error(
                "No matching Staples test PO for order confirmation",
            );
        const existing = await client.query<{
            id: string;
            document_hash: string;
        }>(
            `SELECT id,document_hash FROM staples_test_confirmations
             WHERE payload_id=$1 OR (order_id=$2 AND confirmation_id=$3)`,
            [document.payloadId, document.orderId, document.confirmationId],
        );
        if (existing.rows.length) {
            if (
                existing.rows.length !== 1 ||
                existing.rows[0].document_hash !== hash
            )
                throw new Error("Conflicting Staples test order confirmation");
            await client.query("COMMIT");
            return { confirmationId: existing.rows[0].id, replayed: true };
        }
        const items = document.items.map((item) => {
            const line = po.lines[item.lineNumber - 1];
            if (!line || line.uom !== item.uom)
                throw new Error(
                    "Staples test confirmation line does not match the PO",
                );
            if (
                item.acceptedQuantity > item.quantity ||
                item.quantity > line.quantity
            )
                throw new Error(
                    "Staples test confirmation quantity exceeds the line quantity",
                );
            return {
                order_item_id: line.id,
                confirmed_quantity: item.acceptedQuantity,
                estimated_ship_at: item.estimatedShipAt,
                estimated_delivery_at: item.estimatedDeliveryAt,
            };
        });
        const result = await client.query<{ id: string }>(
            `INSERT INTO staples_test_confirmations
                (order_id,payload_id,confirmation_id,document_hash,notice_at)
             VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id`,
            [
                document.orderId,
                document.payloadId,
                document.confirmationId,
                hash,
                document.noticeAt,
            ],
        );
        const id = result.rows[0]?.id;
        if (!id) throw new Error("Conflicting Staples test order confirmation");
        const saved = await client.query<{ order_item_id: string }>(
            `INSERT INTO staples_test_confirmation_items
                (confirmation_id,order_item_id,confirmed_quantity,estimated_ship_at,estimated_delivery_at)
             SELECT $1,order_item_id,confirmed_quantity,estimated_ship_at,estimated_delivery_at
             FROM jsonb_to_recordset($2::jsonb) AS lines
                (order_item_id uuid,confirmed_quantity integer,estimated_ship_at timestamptz,estimated_delivery_at timestamptz)
             ON CONFLICT (order_item_id) DO NOTHING RETURNING order_item_id`,
            [id, JSON.stringify(items)],
        );
        if (saved.rows.length !== items.length)
            throw new Error("A Staples test PO line is already confirmed");
        await client.query("COMMIT");
        return { confirmationId: id, replayed: false };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

export async function receiveStaplesTestShipNotice(
    xml: string,
    options: Parameters<typeof parseStaplesTestNotice>[1],
    database?: AuthDatabase,
) {
    const notice = parseStaplesTestNotice(xml, options);
    const hash = createHash("sha256")
        .update(JSON.stringify(notice))
        .digest("hex");
    const client = await (database ?? db()).connect();
    try {
        await client.query("BEGIN");
        const {
            rows: [po],
        } = await client.query<{
            status: Status;
            lines: StaplesTestLine[];
            order_status: string;
        }>(
            `SELECT p.status,p.lines,o.status AS order_status
             FROM staples_test_purchase_orders p JOIN orders o ON o.id=p.order_id
             WHERE p.order_id=$1 AND o.is_sandbox FOR UPDATE OF p,o`,
            [notice.orderId],
        );
        if (!po || po.status !== "received" || po.order_status === "cancelled")
            throw new Error(
                "No eligible Staples test purchase order for ship notice",
            );
        const existing = await client.query<{
            id: string;
            notice_hash: string;
        }>(
            `SELECT id,notice_hash FROM staples_test_shipments WHERE payload_id=$1 OR
             (order_id=$2 AND (shipment_id=$3 OR
                 (lower(carrier)=lower($4) AND upper(tracking_number)=upper($5))))`,
            [
                notice.payloadId,
                notice.orderId,
                notice.shipmentId,
                notice.carrier,
                notice.tracking,
            ],
        );
        if (existing.rows.length) {
            if (
                existing.rows.length !== 1 ||
                existing.rows[0].notice_hash !== hash
            )
                throw new Error("Conflicting Staples test ship notice");
            await client.query("COMMIT");
            return { shipmentId: existing.rows[0].id, replayed: true };
        }
        const items = notice.items.map((item) => {
            const line = po.lines[item.lineNumber - 1];
            if (!line || line.sku !== item.sku || line.uom !== item.uom)
                throw new Error(
                    "Staples test ship notice line does not match the PO",
                );
            return {
                orderItemId: line.id,
                ordered: line.quantity,
                shipped: item.quantity,
            };
        });
        const quantities = await client.query<{
            order_item_id: string;
            shipped: string;
        }>(
            `SELECT i.order_item_id,SUM(i.quantity) AS shipped
             FROM staples_test_shipment_items i JOIN staples_test_shipments s ON s.id=i.shipment_id
             WHERE s.order_id=$1 GROUP BY i.order_item_id`,
            [notice.orderId],
        );
        const shipped = new Map(
            quantities.rows.map((row) => [
                row.order_item_id,
                Number(row.shipped),
            ]),
        );
        if (
            items.some(
                (item) =>
                    item.shipped + (shipped.get(item.orderItemId) ?? 0) >
                    item.ordered,
            )
        )
            throw new Error(
                "Staples test shipment quantity exceeds the PO quantity",
            );
        const result = await client.query<{ id: string }>(
            `INSERT INTO staples_test_shipments
                (order_id,payload_id,shipment_id,notice_hash,carrier,tracking_number,shipped_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING id`,
            [
                notice.orderId,
                notice.payloadId,
                notice.shipmentId,
                hash,
                notice.carrier,
                notice.tracking,
                notice.shippedAt,
            ],
        );
        const id = result.rows[0]?.id;
        if (!id) throw new Error("Conflicting Staples test ship notice");
        await client.query(
            `INSERT INTO staples_test_shipment_items(shipment_id,order_item_id,quantity)
             SELECT $1,item,qty FROM unnest($2::uuid[],$3::integer[]) AS lines(item,qty)`,
            [
                id,
                items.map(({ orderItemId }) => orderItemId),
                items.map(({ shipped }) => shipped),
            ],
        );
        await client.query("COMMIT");
        return { shipmentId: id, replayed: false };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

export const staplesTestPackagesSql = `SELECT COALESCE(jsonb_agg(package ORDER BY package.shipped_at,package.id),'[]')
    FROM (SELECT p.id,'Staples' AS supplier,p.carrier,p.tracking_number,p.shipped_at,NULL AS delivered_at,
        (SELECT jsonb_agg(item ORDER BY item.sku_snapshot,item.order_item_id) FROM (
            SELECT pi.order_item_id,pi.quantity,i.description_snapshot,i.sku_snapshot,i.uom_snapshot
            FROM staples_test_shipment_items pi JOIN order_items i ON i.id=pi.order_item_id
            WHERE pi.shipment_id=p.id
        ) item) AS items
    FROM staples_test_shipments p WHERE p.order_id=o.id) package`;
