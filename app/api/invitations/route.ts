import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { currentAccount } from "@/lib/auth/session";
import { authSettings, cookieOptions } from "@/lib/auth/settings";
import {
    acceptInvitation,
    invitationToken,
    previewInvitation,
} from "@/lib/invitations";
import { AccessDenied } from "@/lib/auth/permissions";
import { OrganizationConflict } from "@/lib/organization-management";
import { readBody, sameOrigin } from "@/lib/http";

const pendingCookie = "aviate-pending-invitation";

export async function POST(request: Request) {
    const headers = {
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
    };

    if (!sameOrigin(request))
        return NextResponse.json(
            { error: "Unapproved request origin" },
            { status: 403, headers },
        );

    try {
        const settings = authSettings();
        if (!settings)
            return NextResponse.json(
                { error: "Account access is unavailable." },
                { status: 503, headers },
            );
        if (
            !request.headers.get("content-type")?.startsWith("application/json")
        )
            return NextResponse.json(
                { error: "Expected JSON." },
                { status: 415, headers },
            );

        let input;
        try {
            input = JSON.parse(await readBody(request, 2000));
        } catch {
            return NextResponse.json(
                { error: "Invalid request." },
                { status: 400, headers },
            );
        }

        if (input?.action === "remember") {
            const token = invitationToken.parse(input.token);
            const response = NextResponse.json({ ready: true }, { headers });
            response.cookies.set(pendingCookie, token, {
                ...cookieOptions(settings),
                path: "/api/invitations",
                maxAge: 3600,
            });
            return response;
        }

        if (input?.action === "accept" || input?.action === "preview") {
            const session = await currentAccount();

            if (!session)
                return NextResponse.json(
                    { error: "Sign in to accept your invitation." },
                    { status: 401, headers },
                );

            const token = (await cookies()).get(pendingCookie)?.value;
            if (!token)
                return NextResponse.json(
                    { error: "Open your invitation link again to continue." },
                    { status: 400, headers },
                );
            if (input.action === "preview")
                return NextResponse.json(
                    await previewInvitation(session, token),
                    { headers },
                );

            const result = await acceptInvitation(session, token);
            const response = NextResponse.json(result, { headers });
            response.cookies.set(pendingCookie, "", {
                ...cookieOptions(settings),
                path: "/api/invitations",
                maxAge: 0,
            });
            return response;
        }
        return NextResponse.json(
            { error: "Unknown action." },
            { status: 400, headers },
        );
    } catch (error) {
        if (error instanceof AccessDenied)
            return NextResponse.json(
                { error: "An active, verified account is required." },
                { status: 403, headers },
            );
        if (error instanceof ZodError)
            return NextResponse.json(
                { error: "Open a valid invitation link." },
                { status: 400, headers },
            );
        if (error instanceof OrganizationConflict) {
            return NextResponse.json(
                { error: error.message },
                { status: 409, headers },
            );
        }
        return NextResponse.json(
            { error: "Invitations are temporarily unavailable." },
            { status: 503, headers },
        );
    }
}
