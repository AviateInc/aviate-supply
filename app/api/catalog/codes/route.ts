import { z } from "zod";
import { currentAccount } from "@/lib/auth/session";
import { catalogItemsByCode } from "@/lib/catalog";
import { readBody, sameOrigin } from "@/lib/http";
import { resolveOrganizationPricing } from "@/lib/organization-pricing";

const input = z
    .array(
        z
            .string()
            .trim()
            .min(1)
            .max(100)
            .refine((value) => !value.includes("\0")),
    )
    .min(1)
    .max(100);
const headers = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
    if (!sameOrigin(request))
        return Response.json(
            { error: "Unapproved request origin." },
            { status: 403, headers },
        );
    let codes: string[];
    try {
        codes = [
            ...new Set(
                input
                    .parse(JSON.parse(await readBody(request, 32_000)))
                    .map((code) => code.toLowerCase()),
            ),
        ];
    } catch {
        return Response.json(
            { error: "Enter up to 100 valid SKUs or part numbers." },
            { status: 400, headers },
        );
    }

    try {
        const requested = new URL(request.url).searchParams.get("organization");
        const session =
            process.env.CATALOG_MODE === "live" ? await currentAccount() : null;
        const { scope } = resolveOrganizationPricing(session, requested);
        if (
            process.env.CATALOG_MODE === "live" &&
            requested &&
            requested !== "public" &&
            !scope
        )
            return Response.json(
                { error: "This buying organization is unavailable." },
                { status: 403, headers },
            );
        const products = await catalogItemsByCode(codes, scope);
        return Response.json({ products }, { headers });
    } catch {
        return Response.json(
            { error: "SKU lookup is temporarily unavailable." },
            { status: 503, headers },
        );
    }
}
