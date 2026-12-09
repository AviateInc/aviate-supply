import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
    authSettings,
    cookieOptions,
    flowCookie,
    sessionCookie,
    sessionLifetimeSeconds,
} from "@/lib/auth/settings";
import { decryptAuth } from "@/lib/auth/crypto";
import { finishLogin, parseAuthFlow } from "@/lib/auth/oidc";
import { createAccountSession } from "@/lib/auth/session";

export async function GET(request: Request) {
    const settings = authSettings();

    if (!settings)
        return Response.json(
            { error: "Account access is not configured" },
            { status: 503 },
        );
    let response: NextResponse;

    try {
        const cookieStore = await cookies();
        const encoded = cookieStore.get(flowCookie)?.value;

        if (!encoded) throw new Error("Missing login transaction");
        const flow = parseAuthFlow(
            await decryptAuth(encoded, settings.secret, "login-flow"),
        );
        const callback = new URL("/api/auth/callback", settings.origin);
        callback.search = new URL(request.url).search;

        const { tokens, identity } = await finishLogin(
            settings,
            callback,
            flow,
        );
        const token = await createAccountSession(
            settings,
            identity,
            tokens,
            cookieStore.get(sessionCookie)?.value,
        );

        response = NextResponse.redirect(
            new URL(flow.returnTo, settings.origin),
            303,
        );
        response.cookies.set(sessionCookie, token, {
            ...cookieOptions(settings),
            maxAge: sessionLifetimeSeconds,
        });
    } catch {
        response = NextResponse.redirect(
            new URL("/sign-in?error=signin_failed", settings.origin),
            303,
        );
    }

    response.cookies.set(flowCookie, "", {
        ...cookieOptions(settings),
        maxAge: 0,
    });
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    return response;
}
