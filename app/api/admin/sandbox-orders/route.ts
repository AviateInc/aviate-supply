import { ZodError } from "zod";
import { currentAccount } from "@/lib/auth/session";
import { AccessDenied, requirePermission } from "@/lib/auth/permissions";
import { readBody, sameOrigin } from "@/lib/http";
import { punchoutSession } from "@/lib/punchout";
import {
    createSandboxOrder,
    SandboxOrderConflict,
    sandboxOrdersEnabled,
} from "@/lib/sandbox-orders";

const headers = { "Cache-Control": "no-store" };

function failure(error: string, status: number) {
    return Response.json({ error }, { status, headers });
}

export async function POST(request: Request) {
    if (!sandboxOrdersEnabled())
        return failure("Sandbox order intake is disabled.", 404);
    if (!sameOrigin(request)) return failure("Unapproved request origin.", 403);

    try {
        const session = await currentAccount();
        if (!session) return failure("Sign in to continue.", 401);

        requirePermission(session, "sandbox-orders:create");
        if (await punchoutSession())
            return failure("Return this cart to your purchasing system.", 409);
        if (
            request.headers
                .get("content-type")
                ?.split(";")[0]
                .trim()
                .toLowerCase() !== "application/json"
        )
            return failure("Expected JSON.", 415);

        let input: unknown;

        try {
            input = JSON.parse(await readBody(request, 32_000));
        } catch {
            return failure("Invalid or oversized order request.", 400);
        }

        const result = await createSandboxOrder(session, input);
        return Response.json(
            { ...result, currency: "USD", sandbox: true, charged: false },
            { status: result.replayed ? 200 : 201, headers },
        );
    } catch (error) {
        if (error instanceof AccessDenied)
            return failure("Platform administrator access is required.", 403);
        if (error instanceof ZodError)
            return failure(
                "Check the order items, shipping address, request ID and subtotal.",
                400,
            );
        if (error instanceof SandboxOrderConflict)
            return failure(error.message, 409);
        return failure("Sandbox orders are temporarily unavailable.", 503);
    }
}
