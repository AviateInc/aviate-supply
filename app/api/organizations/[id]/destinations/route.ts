import { ZodError } from "zod";
import { AccessDenied } from "@/lib/auth/permissions";
import { currentAccount } from "@/lib/auth/session";
import { readBody, sameOrigin } from "@/lib/http";
import { punchoutSession } from "@/lib/punchout";
import {
    changeOrganizationDestinations,
    DestinationConflict,
} from "@/lib/organization-destinations";

const headers = { "Cache-Control": "no-store" };
const failure = (error: string, status: number) =>
    Response.json({ error }, { headers, status });

export async function POST(
    request: Request,
    { params }: { params: Promise<{ id: string }> },
) {
    if (!sameOrigin(request)) return failure("Unapproved request origin.", 403);
    if (!request.headers.get("content-type")?.startsWith("application/json"))
        return failure("Expected JSON.", 415);
    let input: unknown;
    try {
        input = JSON.parse(await readBody(request, 8000));
    } catch {
        return failure("Check the destination fields.", 400);
    }
    try {
        const session = await currentAccount();
        if (!session)
            return failure("Sign in to manage organization destinations.", 401);
        if (await punchoutSession())
            return failure(
                "Manage destinations through your purchasing system.",
                409,
            );
        await changeOrganizationDestinations(session, (await params).id, input);
        return Response.json({ saved: true }, { headers });
    } catch (error) {
        if (error instanceof AccessDenied)
            return failure(
                "Destinations are unavailable for this account.",
                403,
            );
        if (error instanceof ZodError)
            return failure(
                error.issues[0]?.message ?? "Check the destination fields.",
                400,
            );
        if (error instanceof DestinationConflict)
            return failure(error.message, 409);
        return failure(
            "Organization destinations are temporarily unavailable.",
            503,
        );
    }
}
