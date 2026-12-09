import { ZodError } from "zod";
import { currentAccount } from "@/lib/auth/session";
import { authSettings } from "@/lib/auth/settings";
import { AccessDenied } from "@/lib/auth/permissions";
import { createInvitation, revokeInvitation } from "@/lib/invitations";
import { OrganizationConflict } from "@/lib/organization-management";
import { readBody, sameOrigin } from "@/lib/http";

export async function POST(request: Request) {
    const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

    if (!sameOrigin(request))
        return Response.json({ error: "Unapproved request origin" }, { status: 403, headers });

    try {
        const session = await currentAccount();

        if (!session) return Response.json({ error: "Sign in to continue." }, { status: 401, headers });
        if (!request.headers.get("content-type")?.startsWith("application/json")) return Response.json({ error: "Expected JSON." }, { status: 415, headers });

        let input;

        try {
            input = JSON.parse(await readBody(request, 4000));
        } catch {
            return Response.json({ error: "Invalid request." }, { status: 400, headers });
        }

        if (!input || typeof input !== "object" || Array.isArray(input)) return Response.json({ error: "Invalid request." }, { status: 400, headers });

        const { action, ...payload } = input;

        if (action === "create") {
            const settings = authSettings();

            if (!settings) throw new AccessDenied();
            const result = await createInvitation(session, payload);
            return Response.json({ id: result.id, url: new URL("/invite#" + result.token, settings.origin).href }, { headers });
        }

        if (action === "revoke") return Response.json(await revokeInvitation(session, payload), { headers });

        return Response.json({ error: "Unknown action." }, { status: 400, headers });
    } catch (error) {
        if (error instanceof AccessDenied) return Response.json({ error: "Platform administrator access required." }, { status: 403, headers });
        if (error instanceof ZodError) return Response.json({ error: "Check the email, organization and business role." }, { status: 400, headers });
        if (error instanceof OrganizationConflict) return Response.json({ error: error.message }, { status: 409, headers });
        return Response.json({ error: "Invitations are temporarily unavailable." }, { status: 503, headers });
    }
}
