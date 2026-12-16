import { z } from "zod";
import { db } from "./db";
import { AccessDenied } from "./auth/permissions";
import type { AccountSession, AuthDatabase } from "./auth/session";
import { cartProducts } from "./catalog";
import type { OrganizationPricing } from "./organization-pricing";
import { writeSavedProduct, type CatalogMode } from "./saved-cart";
import type { CartLine } from "./cart-lines";

export const savedProductCommand = z.discriminatedUnion("action", [
    z
        .object({
            action: z.literal("save"),
            id: z.string().min(1).max(100),
            quantity: z.number().int().min(1).max(999),
        })
        .strict(),
    z
        .object({ action: z.literal("remove"), id: z.string().min(1).max(100) })
        .strict(),
]);

export function shoppingMode(): CatalogMode {
    return process.env.CATALOG_MODE === "live" ? "live" : "demo";
}

export async function readShoppingList(
    session: AccountSession,
    pricing: OrganizationPricing | null,
    database: Pick<AuthDatabase, "query"> = db(),
) {
    const { rows } = await database.query<CartLine>(
        `SELECT product_id AS id,quantity FROM account_saved_products
         JOIN app_users u ON u.id=user_id AND u.disabled_at IS NULL AND u.email_verified
         WHERE user_id=$1 AND catalog_mode=$2 ORDER BY saved_at DESC,product_id`,
        [session.user.id, shoppingMode()],
    );
    const products = await cartProducts(
        rows.map(({ id }) => id),
        pricing,
        database,
    );
    const byId = new Map(products.map((product) => [product.id, product]));
    return rows.map((line) => ({
        ...line,
        product: byId.get(line.id) ?? null,
    }));
}

export async function changeShoppingList(
    session: AccountSession,
    pricing: OrganizationPricing | null,
    command: z.infer<typeof savedProductCommand>,
    database: AuthDatabase = db(),
) {
    const client = await database.connect();
    try {
        await client.query("BEGIN");
        const { rows } = await client.query(
            "SELECT id FROM app_users WHERE id=$1 AND disabled_at IS NULL AND email_verified FOR UPDATE",
            [session.user.id],
        );
        if (!rows.length) throw new AccessDenied();
        const mode = shoppingMode();
        if (command.action === "save") {
            const products = await cartProducts([command.id], pricing, client);
            if (!products.length)
                throw new ShoppingConflict("This product is unavailable.");
            await writeSavedProduct(client, session.user.id, mode, command);
        } else {
            await client.query(
                "DELETE FROM account_saved_products WHERE user_id=$1 AND catalog_mode=$2 AND product_id=$3",
                [session.user.id, mode, command.id],
            );
        }
        await client.query("COMMIT");
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

export class ShoppingConflict extends Error {}
