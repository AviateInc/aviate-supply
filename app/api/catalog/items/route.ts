import { z } from "zod";
import { cartProducts } from "@/lib/catalog";
import { currentAccount } from "@/lib/auth/session";
import { resolveOrganizationPricing } from "@/lib/organization-pricing";
import { readBody, sameOrigin } from "@/lib/http";

const lookup = z
    .array(
        z
            .string()
            .min(1)
            .max(100)
            .refine((id) => !id.includes("\0")),
    )
    .max(100);
const headers = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
    if (!sameOrigin(request))
        return Response.json(
            { error: "Unapproved request origin" },
            { status: 403, headers },
        );
    let ids: string[];
    try {
        ids = lookup.parse(JSON.parse(await readBody(request, 32_000)));
    } catch {
        return Response.json(
            { error: "Invalid product list" },
            { status: 400, headers },
        );
    }
    try {
        const account =
            process.env.CATALOG_MODE === "live" ? await currentAccount() : null;
        const { scope } = resolveOrganizationPricing(
            account,
            new URL(request.url).searchParams.get("organization"),
        );
        return Response.json(
            { products: await cartProducts(ids, scope) },
            { headers },
        );
    } catch {
        return Response.json(
            { error: "Product details are temporarily unavailable" },
            { status: 503, headers },
        );
    }
}
