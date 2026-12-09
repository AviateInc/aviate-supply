import { getCatalog } from "@/lib/catalog";
import { priceCart } from "@/lib/cart";
import { readBody, sameOrigin } from "@/lib/http";
import { punchoutSession } from "@/lib/punchout";

export async function POST(request: Request) {
    if (!sameOrigin(request))
        return Response.json(
            { error: "Unapproved request origin" },
            { status: 403 },
        );
    if (await punchoutSession())
        return Response.json(
            {
                error: "Return this cart to your purchasing system for approval.",
            },
            { status: 409 },
        );

    try {
        const { items } = JSON.parse(await readBody(request, 32_000));
        const catalog = await getCatalog();

        if (catalog.mode === "live")
            return Response.json(
                {
                    error: "Live checkout is not enabled. Payment, shipping, tax and order approval configuration are pending.",
                },
                { status: 503 },
            );
        const cart = priceCart(items, catalog.products);
        return Response.json(
            {
                reference: `DEMO-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
                subtotalCents: cart.subtotalCents,
                currency: "USD",
                persisted: false,
                charged: false,
            },
            { headers: { "Cache-Control": "no-store" } },
        );
    } catch {
        return Response.json(
            { error: "Invalid cart. Check item quantities and availability." },
            { status: 400 },
        );
    }
}
