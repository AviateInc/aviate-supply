import { createHash } from "node:crypto";
import { z } from "zod";
import { AccessDenied, requirePermission } from "./auth/permissions";
import type { AccountSession, AuthDatabase } from "./auth/session";
import { cartSchema, priceCart } from "./cart";
import { db } from "./db";
import { demoProductsById } from "./demo-catalog";
import type { Product } from "./products";

const orderCommand = z
    .object({
        requestId: z.uuid().transform((id) => id.toLowerCase()),
        addressId: z.uuid().transform((id) => id.toLowerCase()),
        addressRevision: z.number().int().min(1).max(2_147_483_647),
        expectedSubtotalCents: z.number().int().nonnegative(),
        items: cartSchema,
    })
    .strict();

export class SandboxOrderConflict extends Error {}

export function sandboxOrdersEnabled() {
    return (
        process.env.SANDBOX_ORDERS_ENABLED === "true" &&
        process.env.CATALOG_MODE === "demo"
    );
}

export async function createSandboxOrder(
    session: AccountSession,
    input: unknown,
    database?: AuthDatabase,
) {
    requirePermission(session, "sandbox-orders:create");
    const {
        requestId,
        addressId,
        addressRevision,
        expectedSubtotalCents,
        items,
    } = orderCommand.parse(input);
    const sortedItems = [...items].sort((a, b) =>
        a.id.localeCompare(b.id, "en"),
    );
    const requestHash = createHash("sha256")
        .update(
            JSON.stringify([
                addressId,
                addressRevision,
                expectedSubtotalCents,
                sortedItems,
            ]),
        )
        .digest("hex");
    const client = await (database ?? db()).connect();

    try {
        await client.query("BEGIN");
        // Serialize submissions for this account and prevent address edits during snapshotting.
        const actor = await client.query(
            "SELECT id FROM app_users WHERE id=$1 AND disabled_at IS NULL AND email_verified=true FOR UPDATE",
            [session.user.id],
        );
        if (!actor.rows.length) throw new AccessDenied();

        const existing = await client.query<{
            order_id: string;
            subtotal_cents: string | number;
            request_hash: string;
        }>(
            `SELECT d.order_id, o.subtotal_cents, d.request_hash
             FROM sandbox_order_details d JOIN orders o ON o.id=d.order_id
             WHERE d.user_id=$1 AND d.request_id=$2`,
            [session.user.id, requestId],
        );

        if (existing.rows[0]) {
            const order = existing.rows[0];
            if (order.request_hash !== requestHash)
                throw new SandboxOrderConflict(
                    "This request ID was already used with different order details.",
                );
            const jobs = await client.query<{ supplier: Product["supplier"] }>(
                "SELECT supplier FROM sandbox_fulfillment_jobs WHERE order_id=$1 ORDER BY supplier",
                [order.order_id],
            );
            await client.query("COMMIT");
            return {
                orderId: order.order_id,
                subtotalCents: Number(order.subtotal_cents),
                suppliers: jobs.rows.map((job) => job.supplier),
                replayed: true,
            };
        }

        const address = await client.query(
            `SELECT recipient,company,line1,line2,city,region,postal_code AS "postalCode",
                    country,phone,instructions FROM account_addresses
             WHERE id=$1 AND user_id=$2 AND revision=$3`,
            [addressId, session.user.id, addressRevision],
        );
        if (!address.rows.length)
            throw new SandboxOrderConflict(
                "The shipping address is unavailable or changed. Review it and try again.",
            );

        const products = demoProductsById(sortedItems.map((item) => item.id));
        if (products.length !== sortedItems.length)
            throw new SandboxOrderConflict(
                "One or more items are unavailable in the sandbox catalog.",
            );
        const { lines, subtotalCents } = priceCart(sortedItems, products);
        if (subtotalCents !== expectedSubtotalCents)
            throw new SandboxOrderConflict(
                "The subtotal changed. Review the current prices and try again.",
            );

        const order = await client.query<{ id: string }>(
            `INSERT INTO orders(idempotency_key,status,subtotal_cents,is_sandbox)
             VALUES ($1,'fulfillment_pending',$2,true) RETURNING id`,
            [`sandbox:${session.user.id}:${requestId}`, subtotalCents],
        );
        const orderId = order.rows[0].id;
        await client.query(
            `INSERT INTO sandbox_order_details(order_id,user_id,request_id,request_hash,shipping_snapshot)
             VALUES ($1,$2,$3,$4,$5)`,
            [orderId, session.user.id, requestId, requestHash, address.rows[0]],
        );
        for (const { product, quantity, unitCents } of lines) {
            await client.query(
                `INSERT INTO order_items(order_id,supplier,sku_snapshot,description_snapshot,uom_snapshot,quantity,unit_price_cents)
                 VALUES ($1,$2,$3,$4,$5,$6,$7)`,
                [
                    orderId,
                    product.supplier,
                    product.sku,
                    product.name,
                    product.unit,
                    quantity,
                    unitCents,
                ],
            );
        }
        const suppliers = [
            ...new Set(lines.map(({ product }) => product.supplier)),
        ].sort();
        await client.query(
            `INSERT INTO sandbox_fulfillment_jobs(order_id,supplier)
             SELECT $1, supplier FROM unnest($2::text[]) AS supplier`,
            [orderId, suppliers],
        );
        await client.query("COMMIT");
        return { orderId, subtotalCents, suppliers, replayed: false };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}
