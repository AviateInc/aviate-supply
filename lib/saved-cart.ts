import { createHash } from "node:crypto";
import { z } from "zod";
import { db } from "./db";
import { AccessDenied } from "./auth/permissions";
import type { AccountSession, AuthDatabase } from "./auth/session";
import {
    canPurchase,
    quantityAllowed,
    quantityRule,
    type Product,
} from "./products";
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
            saveForLater: z.string().min(1).max(100).optional(),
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

export async function readLockedCart(
    client: Pick<AuthDatabase, "query">,
    ownerId: string,
    mode: CatalogMode,
): Promise<SavedCart> {
    const {
        rows: [cart],
    } = await client.query<{ revision: number }>(
        "SELECT revision FROM account_carts WHERE user_id=$1 AND catalog_mode=$2 FOR SHARE",
        [ownerId, mode],
    );
    const items = cart
        ? (
              await client.query<CartLine>(
                  "SELECT product_id AS id,quantity FROM account_cart_items WHERE user_id=$1 AND catalog_mode=$2 ORDER BY product_id",
                  [ownerId, mode],
              )
          ).rows
        : [];
    return { ownerId, revision: cart?.revision ?? 0, items };
}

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

        const cart = await readLockedCart(client, session.user.id, mode);
        await client.query("COMMIT");

        return cart;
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
            const product = products.find(({ id }) => id === line.id);
            const oldQuantity =
                previous.find(({ id }) => id === line.id)?.quantity ?? 0;
            if (
                (!product || !canPurchase(product)) &&
                line.quantity > oldQuantity
            )
                throw new CartConflict(
                    "An item is unavailable. Refresh the catalog and review your cart.",
                );
            if (
                product &&
                canPurchase(product) &&
                line.quantity !== oldQuantity &&
                !quantityAllowed(product, line.quantity)
            )
                throw new CartConflict(
                    `Check the quantity for ${product.name}. ${quantityRule(product)}`,
                );
        }
        items = [...items].sort((a, b) => a.id.localeCompare(b.id));

        if (command.action === "replace" && command.saveForLater) {
            const line = previous.find(({ id }) => id === command.saveForLater);
            if (!line || items.some(({ id }) => id === line.id))
                throw new CartConflict(
                    "Review the item you want to save for later.",
                );
            await writeSavedProduct(client, session.user.id, mode, line);
        }

        if (JSON.stringify(items) !== JSON.stringify(previous)) {
            revision = await replaceSavedItems(
                client,
                session.user.id,
                mode,
                items,
            );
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

// The caller must hold the account cart's write lock.
export async function replaceSavedItems(
    client: Pick<AuthDatabase, "query">,
    ownerId: string,
    mode: CatalogMode,
    items: CartLine[],
) {
    await client.query(
        "DELETE FROM account_cart_items WHERE user_id=$1 AND catalog_mode=$2",
        [ownerId, mode],
    );
    if (items.length)
        await client.query(
            "INSERT INTO account_cart_items(user_id,catalog_mode,product_id,quantity) SELECT $1,$2,unnest($3::text[]),unnest($4::integer[])",
            [
                ownerId,
                mode,
                items.map(({ id }) => id),
                items.map(({ quantity }) => quantity),
            ],
        );
    const updated = await client.query<{ revision: number }>(
        "UPDATE account_carts SET revision=revision+1,updated_at=now() WHERE user_id=$1 AND catalog_mode=$2 RETURNING revision",
        [ownerId, mode],
    );
    return updated.rows[0].revision;
}

export async function writeSavedProduct(
    client: Pick<AuthDatabase, "query">,
    ownerId: string,
    mode: CatalogMode,
    line: CartLine,
) {
    await client.query(
        `INSERT INTO account_saved_products(user_id,catalog_mode,product_id,quantity)
         VALUES ($1,$2,$3,$4) ON CONFLICT (user_id,catalog_mode,product_id)
         DO UPDATE SET quantity=EXCLUDED.quantity,saved_at=now()`,
        [ownerId, mode, line.id, line.quantity],
    );
}
