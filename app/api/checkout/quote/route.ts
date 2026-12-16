import { z } from "zod";
import { currentAccount } from "@/lib/auth/session";
import { cartProducts } from "@/lib/catalog";
import { cartIssues, cartSchema, priceCart } from "@/lib/cart";
import { readBody, sameOrigin } from "@/lib/http";
import { resolveOrganizationPricing } from "@/lib/organization-pricing";

const quoteRequest = z
    .object({
        items: cartSchema,
        expectedSubtotalCents: z.number().int().nonnegative(),
    })
    .strict();
const headers = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
    if (!sameOrigin(request))
        return Response.json(
            { error: "Unapproved request origin" },
            { status: 403, headers },
        );
    if (process.env.CATALOG_MODE !== "live")
        return Response.json(
            { error: "Live catalog quotes are unavailable." },
            { status: 503, headers },
        );

    let input: z.infer<typeof quoteRequest>;
    try {
        input = quoteRequest.parse(JSON.parse(await readBody(request, 32_000)));
    } catch {
        return Response.json(
            { error: "Invalid cart or subtotal." },
            { status: 400, headers },
        );
    }

    try {
        const requested = new URL(request.url).searchParams.get("organization");
        const { scope } = resolveOrganizationPricing(
            await currentAccount(),
            requested,
        );
        if (requested && requested !== "public" && !scope)
            return Response.json(
                {
                    error: "Organization pricing is unavailable for this account.",
                },
                { status: 403, headers },
            );

        const products = await cartProducts(
            input.items.map(({ id }) => id),
            scope,
        );
        if (cartIssues(input.items, products).length)
            return Response.json(
                { error: "One or more cart items are unavailable." },
                { status: 409, headers },
            );

        const { lines, subtotalCents } = priceCart(input.items, products);
        const quote = {
            currency: "USD",
            subtotalCents,
            lines: lines.map(({ id, quantity, unitCents }) => ({
                id,
                quantity,
                unitCents,
            })),
        };
        if (subtotalCents !== input.expectedSubtotalCents)
            return Response.json(
                {
                    ...quote,
                    error: "Prices changed. Refresh your cart to review the updated subtotal.",
                },
                { status: 409, headers },
            );
        return Response.json(quote, { headers });
    } catch {
        return Response.json(
            { error: "Pricing is temporarily unavailable." },
            { status: 503, headers },
        );
    }
}
