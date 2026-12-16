import { z } from "zod";
import { AccessDenied } from "@/lib/auth/permissions";
import { currentAccount } from "@/lib/auth/session";
import { readBody, sameOrigin } from "@/lib/http";
import { resolveOrganizationPricing } from "@/lib/organization-pricing";
import { punchoutSession } from "@/lib/punchout";
import { sandboxOrdersEnabled } from "@/lib/sandbox-orders";
import {
    changeShoppingList,
    savedProductCommand,
    ShoppingConflict,
} from "@/lib/shopping-list";
import {
    changeShoppingQuote,
    shoppingQuoteCommand,
} from "@/lib/shopping-quotes";

const headers = { "Cache-Control": "no-store" };
const failure = (error: string, status: number) =>
    Response.json({ error }, { status, headers });
const inputSchema = z.union([savedProductCommand, shoppingQuoteCommand]);

export async function POST(request: Request) {
    if (!sameOrigin(request)) return failure("Unapproved request origin.", 403);
    let input: z.infer<typeof inputSchema>;
    try {
        input = inputSchema.parse(JSON.parse(await readBody(request, 8_000)));
    } catch {
        return failure("Check your shopping request and try again.", 400);
    }
    try {
        if (await punchoutSession())
            return failure(
                "Manage this cart through your purchasing system.",
                409,
            );
        const session = await currentAccount();
        if (!session)
            return failure(
                "Sign in to manage your shopping list and quotes.",
                401,
            );
        const requested = new URL(request.url).searchParams.get("organization");
        const { scope } = resolveOrganizationPricing(session, requested);
        if (requested && requested !== "public" && !scope)
            return failure("This buying organization is unavailable.", 403);
        if (input.action === "save" || input.action === "remove") {
            await changeShoppingList(session, scope, input);
            return Response.json({ saved: true }, { headers });
        }
        if (
            input.action === "convert" &&
            process.env.CATALOG_MODE !== "live" &&
            !sandboxOrdersEnabled()
        )
            return failure(
                "Checkout review is unavailable in this environment.",
                409,
            );
        const id = await changeShoppingQuote(session, scope, input);
        return Response.json({ id }, { headers });
    } catch (error) {
        if (error instanceof ShoppingConflict)
            return failure(error.message, 409);
        if (error instanceof AccessDenied)
            return failure("This action is unavailable for your account.", 403);
        return failure(
            "Your shopping workspace is temporarily unavailable.",
            503,
        );
    }
}
