import { ZodError } from "zod";
import { AccessDenied } from "@/lib/auth/permissions";
import { currentAccount } from "@/lib/auth/session";
import {
    ContactPreferencesConflict,
    saveContactPreferences,
} from "@/lib/contact-preferences";
import { readBody, sameOrigin } from "@/lib/http";

const headers = { "Cache-Control": "no-store" };
const failure = (error: string, status: number) =>
    Response.json({ error }, { headers, status });

export async function POST(request: Request) {
    if (!sameOrigin(request)) return failure("Unapproved request origin.", 403);
    if (!request.headers.get("content-type")?.startsWith("application/json"))
        return failure("Expected JSON.", 415);
    let input: unknown;
    try {
        input = JSON.parse(await readBody(request, 2048));
    } catch {
        return failure("Check your contact preferences.", 400);
    }
    try {
        const session = await currentAccount();
        if (!session)
            return failure("Sign in to save your contact preferences.", 401);
        return Response.json(await saveContactPreferences(session, input), {
            headers,
        });
    } catch (error) {
        if (error instanceof AccessDenied)
            return failure(
                "Contact preferences are unavailable for this account.",
                403,
            );
        if (error instanceof ZodError)
            return failure("Check your contact preferences.", 400);
        if (error instanceof ContactPreferencesConflict)
            return failure(error.message, 409);
        return failure("Contact preferences are temporarily unavailable.", 503);
    }
}
