import { punchoutSession } from "@/lib/punchout";
import { cartSchema, priceCart } from "@/lib/cart";
import { cartProducts } from "@/lib/catalog";
import { orderMessage } from "@/lib/cxml";
import { readBody, sameOrigin } from "@/lib/http";

export async function POST(request: Request) {
    if (!sameOrigin(request))
        return Response.json(
            { error: "Unapproved request origin" },
            { status: 403 },
        );

    try {
        const session = await punchoutSession();
        if (!session)
            return Response.json(
                {
                    error: "Punchout session expired. Reopen the catalog from your purchasing system.",
                },
                { status: 401 },
            );

        const body = JSON.parse(await readBody(request, 32_000));
        const items = cartSchema.parse(body.items);
        const cart = priceCart(
            items,
            await cartProducts(items.map((item) => item.id)),
        );
        const xml = orderMessage(
            session.buyer_cookie,
            cart.lines.map((l) => ({
                sku: l.product.sku,
                name: l.product.name,
                quantity: l.quantity,
                unitCents: l.unitCents,
                uom:
                    (
                        {
                            pair: "PR",
                            carton: "CT",
                            case: "CS",
                            set: "SET",
                            kit: "KT",
                        } as Record<string, string>
                    )[l.product.unit] || "EA",
            })),
            {
                buyerDomain: session.from_domain,
                buyerIdentity: session.from_identity,
                supplierDomain: session.to_domain,
                supplierIdentity: session.to_identity,
            },
        );

        // Retain the session until expiry so the buyer can retry a browser form submission.
        // No purchase order is accepted or supplier order submitted here.
        return Response.json(
            { returnUrl: session.return_url, xml },
            { headers: { "Cache-Control": "no-store" } },
        );
    } catch {
        return Response.json(
            {
                error: "Unable to return the cart. Verify products and quantities.",
            },
            { status: 400 },
        );
    }
}
