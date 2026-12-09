import { ZodError } from "zod";
import { currentAccount } from "@/lib/auth/session";
import { AccessDenied } from "@/lib/auth/permissions";
import { changeOrganization, OrganizationConflict } from "@/lib/organization-management";
import { readBody, sameOrigin } from "@/lib/http";

export async function POST(request: Request) {
    const headers = { "Cache-Control": "no-store" };

    if (!sameOrigin(request)) {
        return Response.json({ error: "Unapproved request origin" }, { status: 403, headers });
    }

    try {
        const session = await currentAccount();

        if (!session)
            return Response.json(
                { error: "Sign in to continue." },
                { status: 401, headers },
            );
        if (
            !request.headers.get("content-type")?.startsWith("application/json")
        )
            return Response.json(
                { error: "Expected JSON request." },
                { status: 415, headers },
            );

        let input;

        try {
            input = JSON.parse(await readBody(request, 8000));
        } catch {
            return Response.json(
                { error: "Invalid or oversized request." },
                { status: 400, headers },
            );
        }

        return Response.json(await changeOrganization(session, input), {
            headers,
        });
    } catch (error) {
        if (error instanceof AccessDenied)
            return Response.json(
                { error: "Platform administrator access required." },
                { status: 403, headers },
            );
        if (error instanceof ZodError)
            return Response.json(
                { error: "Check the organization name, email and role." },
                { status: 400, headers },
            );
        if (error instanceof OrganizationConflict)
            return Response.json(
                { error: error.message },
                { status: 409, headers },
            );

        return Response.json(
            {
                error: "Account changes are temporarily unavailable. Please try again.",
            },
            { status: 503, headers },
        );
    }
}
