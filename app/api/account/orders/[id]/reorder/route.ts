import { createHash } from "node:crypto";
import { z } from "zod";
import { getAccountOrder } from "@/lib/account-orders";
import { AccessDenied } from "@/lib/auth/permissions";
import { currentAccount } from "@/lib/auth/session";
import { reorderProducts } from "@/lib/catalog";
import { readBody, sameOrigin } from "@/lib/http";
import { resolveOrganizationPricing } from "@/lib/organization-pricing";
import { punchoutSession } from "@/lib/punchout";
import { CartConflict, changeSavedCart } from "@/lib/saved-cart";
import { quantityAllowed } from "@/lib/products";

const command = z.discriminatedUnion("action", [
    z.object({ action: z.literal("preview") }).strict(),
    z
        .object({
            action: z.literal("add"),
            preview: z.string().regex(/^[a-f0-9]{64}$/),
            mergeId: z.uuid(),
        })
        .strict(),
]);
const headers = { "Cache-Control": "no-store" };
const failure = (error: string, status: number) =>
    Response.json({ error }, { status, headers });
const itemKey = (supplier: string, sku: string) =>
    JSON.stringify([supplier, sku]);

export async function POST(
    request: Request,
    { params }: { params: Promise<{ id: string }> },
) {
    if (!sameOrigin(request)) return failure("Unapproved request origin.", 403);
    try {
        if (await punchoutSession())
            return failure(
                "Return your purchasing cart before reordering.",
                409,
            );
        const session = await currentAccount();
        if (!session) return failure("Sign in to reorder.", 401);
        let input: z.infer<typeof command>;
        try {
            input = command.parse(JSON.parse(await readBody(request, 1024)));
        } catch {
            return failure("Review your reorder and try again.", 400);
        }
        const { id } = await params;
        const order = await getAccountOrder(session, id);
        if (!order) return failure("Order not found.", 404);

        const { scope, organizations } = resolveOrganizationPricing(
            session,
            order.organization_id ?? "public",
        );
        const mode = process.env.CATALOG_MODE === "live" ? "live" : "demo";
        const products = await reorderProducts(
            order.lines.map((line) => ({
                supplier: line.supplier,
                sku: line.sku_snapshot,
            })),
            scope,
        );
        const bySku = new Map(
            products.map((product) => [
                itemKey(product.supplier, product.sku),
                product,
            ]),
        );
        const items = new Map<string, number>();
        const lines = order.lines.map((line) => {
            const candidate = bySku.get(
                itemKey(line.supplier, line.sku_snapshot),
            );
            const product =
                candidate && quantityAllowed(candidate, line.quantity)
                    ? candidate
                    : undefined;
            if (product)
                items.set(
                    product.id,
                    Math.max(items.get(product.id) ?? 0, line.quantity),
                );
            return {
                id: line.id,
                supplier: line.supplier,
                sku: line.sku_snapshot,
                name: product?.name ?? line.description_snapshot,
                productId: product?.id ?? null,
                quantity: line.quantity,
                previousCents: line.unit_price_cents,
                currentCents: product ? Math.round(product.price * 100) : null,
            };
        });
        const organization = scope?.organizationId ?? "public";
        const preview = createHash("sha256")
            .update(JSON.stringify([id, mode, organization, lines]))
            .digest("hex");
        if (input.action === "preview")
            return Response.json(
                {
                    lines,
                    preview,
                    organization,
                    organizationName:
                        organizations.find(({ id }) => id === organization)
                            ?.name ?? null,
                },
                { headers },
            );
        if (input.preview !== preview)
            return failure(
                "Prices, availability or your buying organization changed. Review your reorder again.",
                409,
            );
        if (!items.size)
            return failure("These items are currently unavailable.", 409);

        await changeSavedCart(
            session,
            mode,
            {
                action: "merge",
                ownerId: session.user.id,
                catalogMode: mode,
                mergeId: input.mergeId,
                items: [...items].map(([id, quantity]) => ({ id, quantity })),
            },
            products,
        );
        return Response.json({ organization }, { headers });
    } catch (error) {
        if (error instanceof AccessDenied)
            return failure("Sign in again to change your cart.", 403);
        if (error instanceof CartConflict) return failure(error.message, 409);
        if (error instanceof z.ZodError)
            return failure(
                "The reorder exceeds the saved cart limits. Review your cart before trying again.",
                409,
            );
        return failure("Reordering is temporarily unavailable.", 503);
    }
}
