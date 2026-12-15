import { createHash } from "node:crypto";
import { z } from "zod";
import { db } from "./db";
import { AccessDenied } from "./auth/permissions";
import type { AccountSession, AuthDatabase } from "./auth/session";
import type { Product } from "./products";
import { cartLinesSchema, type CartLine } from "./cart-lines";

export type CatalogMode = "demo" | "live";
export type SavedCart = {
    ownerId: string;
    revision: number;
    items: CartLine[];
};

export const savedCartCommand = z.discriminatedUnion("action", [
    z
        .object({
            action: z.literal("replace"),
            ownerId: z.uuid(),
            catalogMode: z.enum(["demo", "live"]),
            revision: z.number().int().nonnegative(),
            items: cartLinesSchema,
        })
        .strict(),
    z
        .object({
            action: z.literal("merge"),
            ownerId: z.uuid(),
            catalogMode: z.enum(["demo", "live"]),
            mergeId: z.uuid(),
            items: cartLinesSchema,
        })
        .strict(),
]);

export class CartConflict extends Error {}
export async function readSavedCart(
    session: AccountSession | null,
    mode: CatalogMode,
    database?: AuthDatabase,
): Promise<SavedCart> {
    if (!session) throw new AccessDenied();
    const client = await (database ?? db()).connect();

    try {
        await client.query("BEGIN");
        const actor = await client.query(
            "SELECT id FROM app_users WHERE id=$1 AND disabled_at IS NULL AND email_verified=true FOR SHARE",
            [session.user.id],
        );
        if (!actor.rows.length) throw new AccessDenied();

        const saved = await client.query(
            "SELECT revision FROM account_carts WHERE user_id=$1 AND catalog_mode=$2 FOR SHARE",
            [session.user.id, mode],
        );
        const items = saved.rows.length
            ? ((
                  await client.query(
                      "SELECT product_id AS id,quantity FROM account_cart_items WHERE user_id=$1 AND catalog_mode=$2 ORDER BY product_id",
                      [session.user.id, mode],
                  )
              ).rows as CartLine[])
            : [];
        await client.query("COMMIT");

        return {
            ownerId: session.user.id,
            revision: saved.rows[0]?.revision ?? 0,
            items,
        };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

export async function changeSavedCart(
    session: AccountSession | null,
    mode: CatalogMode,
    input: unknown,
    products: Product[],
    database?: AuthDatabase,
): Promise<SavedCart> {
    if (!session) throw new AccessDenied();
    const command = savedCartCommand.parse(input);

    if (command.ownerId !== session.user.id) throw new AccessDenied();
    if (command.catalogMode !== mode)
        throw new CartConflict(
            "The catalog mode changed. Refresh before updating this cart.",
        );
    const client = await (database ?? db()).connect();

    try {
        await client.query("BEGIN");
        const actor = await client.query(
            "SELECT id FROM app_users WHERE id=$1 AND disabled_at IS NULL AND email_verified=true FOR SHARE",
            [session.user.id],
        );

        if (!actor.rows.length) throw new AccessDenied();
        await client.query(
            "INSERT INTO account_carts(user_id,catalog_mode) VALUES ($1,$2) ON CONFLICT DO NOTHING",
            [session.user.id, mode],
        );
        const saved = await client.query(
            "SELECT revision FROM account_carts WHERE user_id=$1 AND catalog_mode=$2 FOR UPDATE",
            [session.user.id, mode],
        );

        let revision = saved.rows[0].revision as number;

        const previous = (
            await client.query(
                "SELECT product_id AS id,quantity FROM account_cart_items WHERE user_id=$1 AND catalog_mode=$2 ORDER BY product_id",
                [session.user.id, mode],
            )
        ).rows as CartLine[];

        let items: CartLine[];
        let payloadHash = "";

        if (command.action === "merge") {
            payloadHash = createHash("sha256")
                .update(
                    JSON.stringify(
                        [...command.items].sort((a, b) =>
                            a.id.localeCompare(b.id),
                        ),
                    ),
                )
                .digest("hex");

            const receipt = await client.query(
                "SELECT payload_hash FROM account_cart_merges WHERE user_id=$1 AND catalog_mode=$2 AND merge_id=$3",
                [session.user.id, mode, command.mergeId],
            );

            if (receipt.rows.length) {
                if (receipt.rows[0].payload_hash !== payloadHash)
                    throw new CartConflict(
                        "The items for this cart merge changed. Review them before merging again.",
                    );
                await client.query("COMMIT");
                return { ownerId: session.user.id, revision, items: previous };
            }

            const merged = new Map(
                previous.map((line) => [line.id, line.quantity]),
            );

            for (const line of command.items)
                merged.set(
                    line.id,
                    Math.max(merged.get(line.id) ?? 0, line.quantity),
                );

            items = cartLinesSchema.parse(
                [...merged].map(([id, quantity]) => ({ id, quantity })),
            );
        } else {
            if (command.revision !== revision)
                throw new CartConflict(
                    "Your cart changed in another tab or device. It has been refreshed; review it before trying again.",
                );
            items = command.items;
        }

        for (const line of items) {
            if (
                !products.some((product) => product.id === line.id) &&
                line.quantity >
                    (previous.find((old) => old.id === line.id)?.quantity ?? 0)
            )
                throw new CartConflict(
                    "An item is unavailable. Refresh the catalog and review your cart.",
                );
        }
        items = [...items].sort((a, b) => a.id.localeCompare(b.id));

        if (JSON.stringify(items) !== JSON.stringify(previous)) {
            await client.query(
                "DELETE FROM account_cart_items WHERE user_id=$1 AND catalog_mode=$2",
                [session.user.id, mode],
            );

            if (items.length)
                await client.query(
                    "INSERT INTO account_cart_items(user_id,catalog_mode,product_id,quantity) SELECT $1,$2,unnest($3::text[]),unnest($4::integer[])",
                    [
                        session.user.id,
                        mode,
                        items.map((line) => line.id),
                        items.map((line) => line.quantity),
                    ],
                );
            const updated = await client.query(
                "UPDATE account_carts SET revision=revision+1,updated_at=now() WHERE user_id=$1 AND catalog_mode=$2 RETURNING revision",
                [session.user.id, mode],
            );
            revision = updated.rows[0].revision;
        }

        if (command.action === "merge")
            await client.query(
                "INSERT INTO account_cart_merges(user_id,catalog_mode,merge_id,payload_hash) VALUES ($1,$2,$3,$4)",
                [session.user.id, mode, command.mergeId, payloadHash],
            );
        await client.query("COMMIT");
        return { ownerId: session.user.id, revision, items };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}
