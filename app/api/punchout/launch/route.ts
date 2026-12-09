import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { hashToken, sandboxEnabled } from "@/lib/punchout";

export async function GET(request: Request) {
    if (!sandboxEnabled())
        return new Response("Sandbox unavailable", { status: 503 });
    const token = new URL(request.url).searchParams.get("token");

    if (!token || token.length > 100)
        return new Response("Invalid session", { status: 400 });
    const result = await db().query(
        "UPDATE punchout_sessions SET launched_at=now() WHERE token_hash=$1 AND launched_at IS NULL AND expires_at>now() RETURNING token_hash",
        [hashToken(token)],
    );

    if (!result.rowCount)
        return new Response("Session expired or already used", { status: 410 });
    const response = NextResponse.redirect(
        new URL("/", process.env.APP_ORIGIN),
    );

    response.cookies.set("aviate-punchout", token, {
        httpOnly: true,
        secure: true,
        sameSite: "lax",
        path: "/",
        maxAge: 1800,
    });
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    return response;
}
