import { randomBytes } from "node:crypto";
import { db } from "@/lib/db";
import { buyers, hashToken, sandboxEnabled } from "@/lib/punchout";
import {
    equalSecret,
    parseSetup,
    setupResponse,
    validateReturnUrl,
} from "@/lib/cxml";
import { readBody } from "@/lib/http";
export async function POST(request: Request) {
    if (!sandboxEnabled())
        return new Response(
            '<cXML><Response><Status code="503" text="Punchout sandbox is not configured"/></Response></cXML>',
            { status: 503, headers: { "Content-Type": "application/xml" } },
        );
    try {
        const setup = parseSetup(await readBody(request));
        const buyer = buyers().find(
            (b) =>
                b.fromDomain === setup.fromDomain &&
                b.fromIdentity === setup.fromIdentity &&
                b.senderDomain === setup.senderDomain &&
                b.senderIdentity === setup.senderIdentity &&
                b.toDomain === setup.toDomain &&
                b.toIdentity === setup.toIdentity,
        );
        if (!buyer || !equalSecret(setup.secret, buyer.secret))
            throw new Error("Authentication failed");
        const returnUrl = validateReturnUrl(setup.returnUrl, buyer.returnUrls),
            origin = new URL(process.env.APP_ORIGIN!);
        if (origin.protocol !== "https:")
            throw new Error("HTTPS origin required");
        const token = randomBytes(32).toString("base64url");
        await db().query(
            "INSERT INTO punchout_sessions (token_hash,buyer_id,buyer_name,payload_id,buyer_cookie,return_url,from_domain,from_identity,to_domain,to_identity,expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now()+interval '30 minutes')",
            [
                hashToken(token),
                buyer.id,
                buyer.name,
                setup.payloadId,
                setup.buyerCookie,
                returnUrl,
                buyer.fromDomain,
                buyer.fromIdentity,
                buyer.toDomain,
                buyer.toIdentity,
            ],
        );
        return new Response(
            setupResponse(
                `${origin.origin}/api/punchout/launch?token=${token}`,
            ),
            {
                headers: {
                    "Content-Type": "application/xml",
                    "Cache-Control": "no-store",
                },
            },
        );
    } catch {
        return new Response(
            '<cXML><Response><Status code="400" text="Setup rejected"/></Response></cXML>',
            {
                status: 400,
                headers: {
                    "Content-Type": "application/xml",
                    "Cache-Control": "no-store",
                },
            },
        );
    }
}
