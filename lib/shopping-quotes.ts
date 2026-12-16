import { z } from "zod";
import type { AccountSession, AuthDatabase } from "./auth/session";
import { AccessDenied } from "./auth/permissions";
import { db } from "./db";
import { cartProducts } from "./catalog";
import { cartIssues, priceCart } from "./cart";
import {
    authorizedPricing,
    type OrganizationPricing,
} from "./organization-pricing";
import { shoppingMode, ShoppingConflict } from "./shopping-list";
import type { CartLine } from "./cart-lines";
import { replaceSavedItems } from "./saved-cart";

export const shoppingQuoteCommand = z.discriminatedUnion("action", [
    z
        .object({
            action: z.literal("request"),
            id: z.uuid(),
            previousId: z.uuid().optional(),
            revision: z.number().int().nonnegative(),
            expectedSubtotalCents: z.number().int().nonnegative(),
            note: z.string().trim().max(1000),
        })
        .strict(),
    z.object({ action: z.literal("convert"), id: z.uuid() }).strict(),
]);

type QuoteLine = CartLine & { name: string; sku: string; unitCents: number };
type Quote = {
    id: string;
    seriesId: string;
    version: number;
    organizationId: string | null;
    organizationName: string | null;
    lines: QuoteLine[];
    subtotalCents: string;
    note: string;
    expiresAt: Date;
    createdAt: Date;
    expired: boolean;
    superseded: boolean;
    requestedCartRevision: number;
    previousId: string | null;
};
const quoteColumns = `q.id, q.series_id AS "seriesId", q.version, q.organization_id AS "organizationId",
    (SELECT name FROM organizations WHERE id=q.organization_id) AS "organizationName",
    q.lines, q.subtotal_cents::text AS "subtotalCents", q.note, q.expires_at AS "expiresAt", q.created_at AS "createdAt",
    q.requested_cart_revision AS "requestedCartRevision", q.previous_id AS "previousId",
    q.expires_at <= now() AS expired, EXISTS (
        SELECT 1 FROM account_shopping_quotes newer WHERE newer.series_id=q.series_id AND newer.version > q.version
    ) AS superseded`;
const ownedQuotes = `q.user_id=$1 AND q.catalog_mode=$2
    AND EXISTS (SELECT 1 FROM app_users u WHERE u.id=q.user_id AND u.disabled_at IS NULL AND u.email_verified)
    AND (q.organization_id IS NULL OR EXISTS (${authorizedPricing("q.organization_id", "q.user_id")}))`;

export async function readShoppingQuotes(
    session: AccountSession,
    database: Pick<AuthDatabase, "query"> = db(),
    requestedId?: string,
) {
    return (
        await database.query<Quote>(
            `SELECT ${quoteColumns} FROM account_shopping_quotes q WHERE ${ownedQuotes}
         ORDER BY (q.id=$3::uuid) DESC NULLS LAST,q.created_at DESC,q.id DESC LIMIT 50`,
            [
                session.user.id,
                shoppingMode(),
                z.uuid().safeParse(requestedId).data ?? null,
            ],
        )
    ).rows;
}

export async function openShoppingQuotes(
    session: AccountSession,
    database: Pick<AuthDatabase, "query"> = db(),
) {
    return (
        await database.query<
            Pick<
                Quote,
                | "id"
                | "seriesId"
                | "version"
                | "organizationName"
                | "subtotalCents"
                | "expiresAt"
            >
        >(
            `SELECT q.id,q.series_id AS "seriesId",q.version,
           (SELECT name FROM organizations WHERE id=q.organization_id) AS "organizationName",
           q.subtotal_cents::text AS "subtotalCents",q.expires_at AS "expiresAt"
         FROM account_shopping_quotes q WHERE ${ownedQuotes} AND q.expires_at>now()
           AND NOT EXISTS (SELECT 1 FROM account_shopping_quotes newer WHERE newer.series_id=q.series_id AND newer.version>q.version)
         ORDER BY q.created_at DESC,q.id DESC LIMIT 4`,
            [session.user.id, shoppingMode()],
        )
    ).rows;
}

export async function changeShoppingQuote(
    session: AccountSession,
    pricing: OrganizationPricing | null,
    command: z.infer<typeof shoppingQuoteCommand>,
    database: AuthDatabase = db(),
) {
    const mode = shoppingMode();
    const owner = session.user.id;
    const organization = pricing?.organizationId ?? null;
    const client = await database.connect();
    const findQuote = async (id: string) =>
        (
            await client.query<Quote>(
                `SELECT ${quoteColumns} FROM account_shopping_quotes q WHERE ${ownedQuotes} AND q.id=$3`,
                [owner, mode, id],
            )
        ).rows[0];
    const lockCart = async () => {
        await client.query(
            "INSERT INTO account_carts(user_id,catalog_mode) VALUES ($1,$2) ON CONFLICT DO NOTHING",
            [owner, mode],
        );
        const {
            rows: [cart],
        } = await client.query<{ revision: number }>(
            "SELECT revision FROM account_carts WHERE user_id=$1 AND catalog_mode=$2 FOR UPDATE",
            [owner, mode],
        );
        const { rows: items } = await client.query<CartLine>(
            "SELECT product_id AS id,quantity FROM account_cart_items WHERE user_id=$1 AND catalog_mode=$2 ORDER BY product_id",
            [owner, mode],
        );
        return { ...cart, items };
    };

    try {
        await client.query("BEGIN");
        const user = await client.query(
            "SELECT id FROM app_users WHERE id=$1 AND disabled_at IS NULL AND email_verified FOR UPDATE",
            [owner],
        );
        if (!user.rows.length) throw new AccessDenied();
        if (
            organization &&
            !(
                await client.query(authorizedPricing("$1", "$2"), [
                    organization,
                    owner,
                ])
            ).rows.length
        )
            throw new AccessDenied();

        if (command.action === "convert") {
            const quote = await findQuote(command.id);
            if (
                !quote ||
                quote.organizationId !== organization ||
                quote.expired ||
                quote.superseded
            )
                throw new ShoppingConflict(
                    "Only the latest, unexpired quote in the original buying context can be used.",
                );
            const cart = await lockCart();
            const items = quote.lines.map(({ id, quantity }) => ({
                id,
                quantity,
            }));
            const products = await cartProducts(
                items.map(({ id }) => id),
                pricing,
                client,
            );
            if (
                cartIssues(items, products).length ||
                priceCart(items, products).lines.some(
                    ({ unitCents }, i) =>
                        unitCents !== quote.lines[i].unitCents,
                )
            )
                throw new ShoppingConflict(
                    "Price or availability changed. Request a new quote before continuing.",
                );
            if (
                cart.items.length &&
                JSON.stringify(cart.items) !== JSON.stringify(items)
            )
                throw new ShoppingConflict(
                    "Your cart contains other items. Save or remove them before using this quote.",
                );
            if (!cart.items.length)
                await replaceSavedItems(client, owner, mode, items);
            await client.query("COMMIT");
            return quote.id;
        }

        const replay = await findQuote(command.id);
        if (replay) {
            if (
                replay.organizationId !== organization ||
                replay.note !== command.note ||
                Number(replay.subtotalCents) !==
                    command.expectedSubtotalCents ||
                replay.requestedCartRevision !== command.revision ||
                replay.previousId !== (command.previousId ?? null)
            )
                throw new ShoppingConflict(
                    "This request ID already belongs to another quote.",
                );
            await client.query("COMMIT");
            return replay.id;
        }
        const previous = command.previousId
            ? await findQuote(command.previousId)
            : null;
        if (
            command.previousId &&
            (!previous ||
                previous.organizationId !== organization ||
                previous.superseded)
        )
            throw new ShoppingConflict(
                "Use the latest quote version in the original buying context.",
            );

        const cart = await lockCart();
        if (!cart.items.length || cart.revision !== command.revision)
            throw new ShoppingConflict(
                "Your saved cart changed. Review it before requesting a quote.",
            );
        const products = await cartProducts(
            cart.items.map(({ id }) => id),
            pricing,
            client,
        );
        if (cartIssues(cart.items, products).length)
            throw new ShoppingConflict(
                "Resolve unavailable items or quantities before requesting a quote.",
            );
        const { lines, subtotalCents } = priceCart(cart.items, products);
        if (subtotalCents !== command.expectedSubtotalCents)
            throw new ShoppingConflict(
                "Prices changed. Refresh your cart before requesting a quote.",
            );

        await client.query(
            `INSERT INTO account_shopping_quotes(id,series_id,version,user_id,organization_id,catalog_mode,lines,subtotal_cents,note,requested_cart_revision,previous_id)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
            [
                command.id,
                previous?.seriesId ?? command.id,
                (previous?.version ?? 0) + 1,
                owner,
                organization,
                mode,
                JSON.stringify(
                    lines.map(({ id, quantity, unitCents, product }) => ({
                        id,
                        quantity,
                        unitCents,
                        name: product.name,
                        sku: product.sku,
                    })),
                ),
                subtotalCents,
                command.note,
                command.revision,
                command.previousId ?? null,
            ],
        );
        await client.query("COMMIT");
        return command.id;
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}
