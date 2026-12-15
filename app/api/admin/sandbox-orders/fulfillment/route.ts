import { ZodError } from "zod";
import { AccessDenied, requirePermission } from "@/lib/auth/permissions";
import { currentAccount } from "@/lib/auth/session";
import { readBody, sameOrigin } from "@/lib/http";
import { punchoutSession } from "@/lib/punchout";
import { recordSandboxPackage } from "@/lib/sandbox-packages";
import {
    recordSandboxFulfillment,
    SandboxFulfillmentNotFound,
} from "@/lib/sandbox-fulfillment";
import {
    SandboxOrderConflict,
    sandboxOrdersEnabled,
} from "@/lib/sandbox-orders";

const headers = { "Cache-Control": "no-store" };

function failure(error: string, status: number) {
    return Response.json({ error }, { status, headers });
}

export async function POST(request: Request) {
    if (!sandboxOrdersEnabled())
        return failure("Sandbox fulfillment is disabled.", 404);
    if (!sameOrigin(request)) return failure("Unapproved request origin.", 403);

    try {
        const session = await currentAccount();
        if (!session) return failure("Sign in to continue.", 401);

        requirePermission(session, "sandbox-orders:fulfill");

        if (await punchoutSession())
            return failure(
                "Sandbox fulfillment is unavailable during punchout.",
                409,
            );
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
            input = JSON.parse(await readBody(request, 16000));
        } catch {
            return failure("Invalid or oversized fulfillment request.", 400);
        }

        const status =
            input && typeof input === "object" && "status" in input
                ? input.status
                : null;
        const result =
            status === "package-shipped" || status === "package-delivered"
                ? await recordSandboxPackage(session, input)
                : await recordSandboxFulfillment(session, input);
        return Response.json(
            { ...result, sandbox: true },
            { status: result.replayed ? 200 : 201, headers },
        );
    } catch (error) {
        if (error instanceof AccessDenied)
            return failure("Platform administrator access is required.", 403);
        if (error instanceof ZodError)
            return failure(
                "Check the order ID, supplier, event ID and fulfillment details.",
                400,
            );
        if (error instanceof SandboxFulfillmentNotFound)
            return failure(error.message, 404);
        if (error instanceof SandboxOrderConflict)
            return failure(error.message, 409);
        return failure("Sandbox fulfillment is temporarily unavailable.", 503);
    }
}
