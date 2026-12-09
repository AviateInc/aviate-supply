import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
    authSettings,
    cookieOptions,
    flowCookie,
    sessionCookie,
} from "@/lib/auth/settings";
import { decryptAuth } from "@/lib/auth/crypto";
import { endLogin } from "@/lib/auth/oidc";
import { revokeAccountSession } from "@/lib/auth/session";
import { sameOrigin } from "@/lib/http";

export async function POST(request: Request) {
    if (!sameOrigin(request))
        return Response.json(
            { error: "Unapproved request origin" },
            { status: 403 },
        );
    const settings = authSettings();
    if (!settings)
        return Response.json(
            { error: "Account access is not configured" },
            { status: 503 },
        );

    let destination = new URL("/signed-out", settings.origin);
    const token = (await cookies()).get(sessionCookie)?.value;

    if (token) {
        let encrypted: string | undefined;

        try {
            encrypted = await revokeAccountSession(token);
        } catch {
            return Response.json(
                { error: "Unable to finish signing out. Please try again." },
                { status: 503, headers: { "Cache-Control": "no-store" } },
            );
        }

        try {
            const stored = encrypted
                ? await decryptAuth(
                      encrypted,
                      settings.secret,
                      "session-tokens",
                  )
                : null;
            destination = await endLogin(
                settings,
                typeof stored?.refreshToken === "string"
                    ? stored.refreshToken
                    : undefined,
            );
        } catch {
            destination.searchParams.set("provider", "unavailable");
        }
    }

    const response = NextResponse.redirect(destination, 303);

    for (const name of [sessionCookie, flowCookie])
        response.cookies.set(name, "", {
            ...cookieOptions(settings),
            maxAge: 0,
        });
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    return response;
}
