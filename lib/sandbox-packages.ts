import { createHash } from "node:crypto";
import { z } from "zod";
import { requirePermission } from "./auth/permissions";
import type { AccountSession, AuthDatabase } from "./auth/session";
import { db } from "./db";
import {
    lockSandboxFulfillmentJob,
    SandboxFulfillmentNotFound,
} from "./sandbox-fulfillment";
import { SandboxOrderConflict } from "./sandbox-orders";

const uuid = z.uuid().transform((id) => id.toLowerCase());
const packageFields = {
    orderId: uuid,
    supplier: z.enum(["Grainger", "Staples"]),
    packageId: uuid,
};
const commandSchema = z.discriminatedUnion("status", [
    z.strictObject({
        ...packageFields,
        status: z.literal("package-shipped"),
        carrier: z
            .string()
            .trim()
            .min(1)
            .max(80)
            .refine((value) => value.isWellFormed() && !value.includes("\0")),
        trackingNumber: z
            .string()
            .trim()
            .regex(/^[a-zA-Z0-9-]{1,80}$/),
        items: z
            .array(
                z.strictObject({
                    orderItemId: uuid,
                    quantity: z.number().int().min(1).max(999),
                }),
            )
            .min(1)
            .max(100)
            .refine(
                (items) =>
                    new Set(items.map(({ orderItemId }) => orderItemId))
                        .size === items.length,
            ),
    }),
    z.strictObject({
        ...packageFields,
        status: z.literal("package-delivered"),
    }),
]);

export type SandboxPackage = {
    id: string;
    supplier: string;
    carrier: string;
    tracking_number: string;
    shipped_at: string;
    delivered_at: string | null;
    items: {
        order_item_id: string;
        quantity: number;
        description_snapshot: string;
        sku_snapshot: string;
        uom_snapshot: string;
    }[];
};

export function sandboxPackagesSql(order: "o.id" | "$1") {
    return `SELECT COALESCE(jsonb_agg(package ORDER BY package.shipped_at,package.id),'[]') AS packages
        FROM (SELECT p.id,p.supplier,p.carrier,p.tracking_number,p.shipped_at,p.delivered_at,
            (SELECT jsonb_agg(item ORDER BY item.sku_snapshot,item.order_item_id) FROM (
                SELECT pi.order_item_id,pi.quantity,i.description_snapshot,i.sku_snapshot,i.uom_snapshot
                FROM sandbox_fulfillment_package_items pi JOIN order_items i ON i.id=pi.order_item_id
                WHERE pi.package_id=p.id
            ) item) AS items
        FROM sandbox_fulfillment_packages p WHERE p.order_id=${order}) package`;
}

export function packageProgress(
    packages: SandboxPackage[],
    orderedQuantity: number,
) {
    let shipped = 0;
    let delivered = 0;
    for (const parcel of packages) {
        const units = parcel.items.reduce(
            (sum, item) => sum + item.quantity,
            0,
        );
        shipped += units;
        if (parcel.delivered_at) delivered += units;
    }
    if (delivered === orderedQuantity) return "Delivered";
    if (delivered) return "Partially delivered";
    return shipped === orderedQuantity ? "Shipped" : "Partially shipped";
}

export async function recordSandboxPackage(
    session: AccountSession,
    input: unknown,
    database?: AuthDatabase,
) {
    requirePermission(session, "sandbox-orders:fulfill");
    const command = commandSchema.parse(input);
    const { orderId, supplier, packageId } = command;
    const client = await (database ?? db()).connect();
    try {
        await client.query("BEGIN");
        await lockSandboxFulfillmentJob(
            client,
            session.user.id,
            orderId,
            supplier,
        );
        const {
            rows: [existing],
        } = await client.query<{
            request_hash: string;
            delivered_at: Date | null;
        }>(
            `SELECT request_hash,delivered_at FROM sandbox_fulfillment_packages WHERE id=$1 AND order_id=$2 AND supplier=$3`,
            [packageId, orderId, supplier],
        );
        let replayed = false;
        if (command.status === "package-delivered") {
            if (!existing)
                throw new SandboxFulfillmentNotFound(
                    "This sandbox package was not found.",
                );
            replayed = Boolean(existing.delivered_at);
            if (!replayed)
                await client.query(
                    "UPDATE sandbox_fulfillment_packages SET delivered_at=now(),delivered_by=$2 WHERE id=$1",
                    [packageId, session.user.id],
                );
        } else {
            const items = [...command.items].sort((a, b) =>
                a.orderItemId.localeCompare(b.orderItemId),
            );
            const hash = createHash("sha256")
                .update(
                    JSON.stringify([
                        command.carrier,
                        command.trackingNumber,
                        items,
                    ]),
                )
                .digest("hex");
            if (existing) {
                if (existing.request_hash !== hash)
                    throw new SandboxOrderConflict(
                        "This package ID was already used with different details.",
                    );
                replayed = true;
            } else {
                const {
                    rows: [latest],
                } = await client.query<{ status: string }>(
                    `SELECT status FROM sandbox_fulfillment_events WHERE order_id=$1 AND supplier=$2 ORDER BY sequence DESC LIMIT 1`,
                    [orderId, supplier],
                );
                if (latest?.status !== "acknowledged")
                    throw new SandboxOrderConflict(
                        "Packages require an acknowledged supplier job.",
                    );

                const { rows: remaining } = await client.query<{
                    id: string;
                    quantity: number;
                }>(
                    `SELECT i.id,(i.quantity-COALESCE(SUM(pi.quantity),0))::integer AS quantity
                     FROM order_items i LEFT JOIN sandbox_fulfillment_package_items pi ON pi.order_item_id=i.id
                     WHERE i.order_id=$1 AND i.supplier=$2 AND i.id=ANY($3::uuid[])
                     GROUP BY i.id`,
                    [
                        orderId,
                        supplier,
                        items.map(({ orderItemId }) => orderItemId),
                    ],
                );
                const quantities = new Map(
                    remaining.map(({ id, quantity }) => [id, quantity]),
                );
                if (
                    items.some(
                        ({ orderItemId, quantity }) =>
                            quantity > (quantities.get(orderItemId) ?? 0),
                    )
                )
                    throw new SandboxOrderConflict(
                        "Package quantities exceed the unshipped quantities for this supplier.",
                    );

                const inserted = await client.query(
                    `INSERT INTO sandbox_fulfillment_packages(id,order_id,supplier,request_hash,carrier,tracking_number,shipped_by)
                     VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING id`,
                    [
                        packageId,
                        orderId,
                        supplier,
                        hash,
                        command.carrier,
                        command.trackingNumber,
                        session.user.id,
                    ],
                );
                if (!inserted.rows.length)
                    throw new SandboxOrderConflict(
                        "The tracking number or package ID is already recorded.",
                    );
                await client.query(
                    `INSERT INTO sandbox_fulfillment_package_items(package_id,order_item_id,quantity)
                     SELECT $1,unnest($2::uuid[]),unnest($3::integer[])`,
                    [
                        packageId,
                        items.map(({ orderItemId }) => orderItemId),
                        items.map(({ quantity }) => quantity),
                    ],
                );
            }
        }
        await client.query("COMMIT");
        return {
            orderId,
            supplier,
            packageId,
            status:
                command.status === "package-delivered" || existing?.delivered_at
                    ? "delivered"
                    : "shipped",
            replayed,
        };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}
