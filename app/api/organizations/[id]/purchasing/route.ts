import { ZodError } from "zod";
import { currentAccount } from "@/lib/auth/session";
import { AccessDenied } from "@/lib/auth/permissions";
import { readBody, sameOrigin } from "@/lib/http";
import { punchoutSession } from "@/lib/punchout";
import {
    changeOrganizationPurchasing,
    PurchasingConflict,
} from "@/lib/organization-purchasing";

const headers = { "Cache-Control": "no-store" };
const failure = (error: string, status: number) =>
    Response.json({ error }, { status, headers });

export async function POST(
    request: Request,
    { params }: { params: Promise<{ id: string }> },
) {
    if (!sameOrigin(request)) return failure("Unapproved request origin.", 403);
    if (!request.headers.get("content-type")?.startsWith("application/json"))
        return failure("Expected JSON.", 415);
    let input: unknown;
    try {
        input = JSON.parse(await readBody(request, 12_000));
    } catch {
        return failure("Check the request and try again.", 400);
    }
    try {
        const session = await currentAccount();
        if (!session) return failure("Sign in to access purchasing.", 401);
        if (await punchoutSession())
            return failure(
                "Return your punchout cart through your buying system first.",
                409,
            );
        const { id } = await params;
        const requisitionId = await changeOrganizationPurchasing(
            session,
            id,
            input,
        );
        return Response.json({ requisitionId }, { headers });
    } catch (error) {
        if (error instanceof ZodError)
            return failure("Check the submitted fields and try again.", 400);
        if (error instanceof AccessDenied)
            return failure(
                "This purchasing action is unavailable for your account.",
                403,
            );
        if (error instanceof PurchasingConflict)
            return failure(error.message, 409);
        if (error instanceof Error && "code" in error && error.code === "23505")
            return failure(
                "This code or request ID is already in use. Refresh and review the latest records.",
                409,
            );
        return failure(
            "Organization purchasing is temporarily unavailable.",
            503,
        );
    }
}
