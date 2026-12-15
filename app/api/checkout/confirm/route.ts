import { z } from "zod";
import { AccessDenied } from "@/lib/auth/permissions";
import { currentAccount } from "@/lib/auth/session";
import { authSettings } from "@/lib/auth/settings";
import { readBody, sameOrigin } from "@/lib/http";
import { punchoutSession } from "@/lib/punchout";
import {
    confirmSandboxCheckout,
    SandboxOrderConflict,
    sandboxOrdersEnabled,
} from "@/lib/sandbox-orders";

const inputSchema = z
    .object({ reviewToken: z.string().min(1).max(30_000) })
    .strict();
const headers = { "Cache-Control": "no-store" };
const failure = (error: string, status: number) =>
    Response.json({ error }, { status, headers });

export async function POST(request: Request) {
    if (!sandboxOrdersEnabled())
        return failure("Sandbox checkout is unavailable.", 404);
    if (!sameOrigin(request)) return failure("Unapproved request origin.", 403);

    try {
        if (await punchoutSession())
            return failure("Return this cart to your purchasing system.", 409);
        const session = await currentAccount();
        if (!session) return failure("Sign in to confirm your checkout.", 401);

        let input: z.infer<typeof inputSchema>;
        try {
            input = inputSchema.parse(
                JSON.parse(await readBody(request, 32_000)),
            );
        } catch {
            return failure("Review your cart before confirming.", 400);
        }
        const result = await confirmSandboxCheckout(
            session,
            input.reviewToken,
            authSettings()!.secret,
        );
        return Response.json(
            { ...result, currency: "USD", sandbox: true, charged: false },
            {
                status: result.replayed ? 200 : 201,
                headers,
            },
        );
    } catch (error) {
        if (error instanceof AccessDenied)
            return failure(
                "This checkout review is unavailable for your account.",
                403,
            );
        if (error instanceof SandboxOrderConflict)
            return failure(error.message, 409);
        return failure(
            "Order confirmation is temporarily unavailable. Retry this confirmation.",
            503,
        );
    }
}
