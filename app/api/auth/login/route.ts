import { NextResponse } from "next/server";
import { authSettings, cookieOptions, flowCookie } from "@/lib/auth/settings";
import { beginLogin } from "@/lib/auth/oidc";
import { encryptAuth } from "@/lib/auth/crypto";
import { readBody, sameOrigin } from "@/lib/http";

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

    try {
        if (
            !request.headers
                .get("content-type")
                ?.startsWith("application/x-www-form-urlencoded")
        )
            throw new Error("Invalid form");

        const form = new URLSearchParams(await readBody(request, 8000));
        const { url, flow } = await beginLogin(
            settings,
            form.get("returnTo"),
            form.get("theme"),
        );
        const response = NextResponse.redirect(url, 303);

        response.cookies.set(
            flowCookie,
            await encryptAuth(flow, settings.secret, "login-flow", 600),
            { ...cookieOptions(settings), maxAge: 600 },
        );
        response.headers.set("Cache-Control", "no-store");
        response.headers.set("Referrer-Policy", "no-referrer");
        return response;
    } catch {
        return NextResponse.redirect(
            new URL("/sign-in?error=unavailable", settings.origin),
            303,
        );
    }
}
