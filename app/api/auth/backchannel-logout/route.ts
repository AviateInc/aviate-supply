import { authSettings } from "@/lib/auth/settings";
import {
    applyBackchannelLogout,
    verifyLogoutToken,
} from "@/lib/auth/backchannel";
import { readBody } from "@/lib/http";

export async function POST(request: Request) {
    let settings;

    try {
        settings = authSettings();
    } catch {
        /* Treat invalid configuration as unavailable. */
    }

    const headers = { "Cache-Control": "no-store" };

    if (!settings)
        return Response.json(
            { error: "Identity service unavailable" },
            { status: 503, headers },
        );
    let event;

    try {
        if (
            !request.headers
                .get("content-type")
                ?.startsWith("application/x-www-form-urlencoded")
        )
            throw new Error("Invalid content type");
        const form = new URLSearchParams(await readBody(request, 32000));
        const tokens = form.getAll("logout_token");

        if (tokens.length !== 1) throw new Error("Expected one logout token");
        event = await verifyLogoutToken(tokens[0], settings);
    } catch {
        return Response.json(
            { error: "Invalid logout request" },
            { status: 400, headers },
        );
    }

    try {
        await applyBackchannelLogout(event);
        return new Response(null, { status: 200, headers });
    } catch {
        return Response.json(
            { error: "Logout processing unavailable" },
            { status: 503, headers },
        );
    }
}
