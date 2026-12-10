import { ZodError } from "zod";
import { currentAccount } from "./auth/session";
import { authSettings } from "./auth/settings";
import { AccessDenied, can } from "./auth/permissions";
import {
    changeOrganization,
    OrganizationConflict,
} from "./organization-management";
import { createInvitation, revokeInvitation } from "./invitations";
import { readBody, sameOrigin } from "./http";

export async function organizationMembershipRequest(
    request: Request,
    platformOnly = false,
) {
    const headers = { "Cache-Control": "no-store" };

    if (!sameOrigin(request)) {
        return Response.json(
            { error: "Unapproved request origin" },
            { status: 403, headers },
        );
    }

    try {
        const session = await currentAccount();
        if (session && platformOnly && !can(session, "organizations:manage"))
            throw new AccessDenied();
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
                {
                    error: "You do not have permission to manage this organization or role.",
                },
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

export async function organizationInvitationRequest(
    request: Request,
    platformOnly = false,
) {
    const headers = {
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
    };

    if (!sameOrigin(request))
        return Response.json(
            { error: "Unapproved request origin" },
            { status: 403, headers },
        );

    try {
        const session = await currentAccount();
        if (session && platformOnly && !can(session, "organizations:manage"))
            throw new AccessDenied();
        if (!session)
            return Response.json(
                { error: "Sign in to continue." },
                { status: 401, headers },
            );
        if (
            !request.headers.get("content-type")?.startsWith("application/json")
        )
            return Response.json(
                { error: "Expected JSON." },
                { status: 415, headers },
            );

        let input;

        try {
            input = JSON.parse(await readBody(request, 4000));
        } catch {
            return Response.json(
                { error: "Invalid request." },
                { status: 400, headers },
            );
        }

        if (!input || typeof input !== "object" || Array.isArray(input))
            return Response.json(
                { error: "Invalid request." },
                { status: 400, headers },
            );

        const { action, ...payload } = input;

        if (action === "create") {
            const settings = authSettings();
            if (!settings) throw new AccessDenied();
            const result = await createInvitation(session, payload);
            return Response.json(
                {
                    id: result.id,
                    url: new URL("/invite#" + result.token, settings.origin)
                        .href,
                },
                { headers },
            );
        }

        if (action === "revoke")
            return Response.json(await revokeInvitation(session, payload), {
                headers,
            });

        return Response.json(
            { error: "Unknown action." },
            { status: 400, headers },
        );
    } catch (error) {
        if (error instanceof AccessDenied)
            return Response.json(
                {
                    error: "You do not have permission to manage this organization or role.",
                },
                { status: 403, headers },
            );
        if (error instanceof ZodError)
            return Response.json(
                { error: "Check the email, organization and business role." },
                { status: 400, headers },
            );
        if (error instanceof OrganizationConflict)
            return Response.json(
                { error: error.message },
                { status: 409, headers },
            );

        return Response.json(
            { error: "Invitations are temporarily unavailable." },
            { status: 503, headers },
        );
    }
}
