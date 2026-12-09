import {
    createRemoteJWKSet,
    customFetch,
    jwtVerify,
    type JWTVerifyGetKey,
} from "jose";
import { z } from "zod";
import { db } from "../db";
import type { AuthDatabase } from "./session";
import type { AuthSettings } from "./settings";
import { identityConfiguration } from "./oidc";

const eventName = "http://schemas.openid.net/event/backchannel-logout";
const claimsSchema = z
    .object({
        iss: z.string().min(1),
        jti: z.string().min(1).max(255),
        iat: z.number().int().nonnegative(),
        sid: z.string().min(1).max(1024).optional(),
        sub: z.string().min(1).max(255).optional(),
    })
    .refine(
        (value) => value.sid || value.sub,
        "Logout requires a session or subject",
    );

export type LogoutEvent = z.infer<typeof claimsSchema>;
const keySets = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

async function logoutKeys(settings: AuthSettings) {
    const config = await identityConfiguration(settings);
    const address = config.serverMetadata().jwks_uri;

    if (!address) throw new Error("Identity keys unavailable");
    const url = new URL(address);

    if (url.origin !== new URL(settings.issuer).origin)
        throw new Error("Unapproved identity keys");
    const cacheKey = JSON.stringify([address, settings.internalOrigin]);

    let keys = keySets.get(cacheKey);

    if (!keys) {
        keys = createRemoteJWKSet(url, {
            timeoutDuration: 7000,
            [customFetch]: async (input, options) => {
                const external = new URL(input);

                if (external.origin !== new URL(settings.issuer).origin)
                    throw new Error("Unapproved identity request");
                const target = settings.internalOrigin
                    ? new URL(
                          external.pathname + external.search,
                          settings.internalOrigin,
                      )
                    : external;
                return fetch(target, { ...options, redirect: "error" });
            },
        });

        keySets.set(cacheKey, keys);
    }

    return keys;
}

export async function verifyLogoutToken(
    token: string,
    settings: AuthSettings,
    verificationKey?: JWTVerifyGetKey,
): Promise<LogoutEvent> {
    if (!token || token.length > 16000)
        throw new Error("Invalid logout token size");

    const { payload, protectedHeader } = await jwtVerify(
        token,
        verificationKey || (await logoutKeys(settings)),
        {
            issuer: settings.issuer,
            audience: settings.clientId,
            algorithms: ["RS256"],
            maxTokenAge: 120,
            clockTolerance: 5,
            requiredClaims: ["iss", "aud", "iat", "jti"],
        },
    );

    if (
        protectedHeader.typ &&
        !["JWT", "logout+jwt"].includes(protectedHeader.typ)
    )
        throw new Error("Invalid logout token type");
    if ("nonce" in payload)
        throw new Error("A login token cannot be used for logout");
    const events = payload.events;

    if (!events || typeof events !== "object" || Array.isArray(events))
        throw new Error("Missing logout event");
    const event = (events as Record<string, unknown>)[eventName];

    if (!event || typeof event !== "object" || Array.isArray(event))
        throw new Error("Invalid logout event");
    return claimsSchema.parse(payload);
}

export async function applyBackchannelLogout(
    event: LogoutEvent,
    database: AuthDatabase = db(),
) {
    const client = await database.connect();

    try {
        await client.query("BEGIN");
        const receipt = await client.query(
            "INSERT INTO auth_logout_events (issuer,jti,issued_at) VALUES ($1,$2,to_timestamp($3)) ON CONFLICT DO NOTHING RETURNING jti",
            [event.iss, event.jti, event.iat],
        );

        if (!receipt.rowCount) {
            await client.query("COMMIT");
            return { replayed: true, revoked: 0 };
        }

        const removed = await client.query(
            "DELETE FROM auth_sessions s USING app_users u WHERE s.user_id=u.id AND u.issuer=$1 AND " +
                "(($2::text IS NOT NULL AND s.oidc_sid=$2 AND ($3::text IS NULL OR u.subject=$3)) OR ($2::text IS NULL AND u.subject=$3))",
            [event.iss, event.sid || null, event.sub || null],
        );

        await client.query("COMMIT");
        return { replayed: false, revoked: removed.rowCount || 0 };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

export async function cleanupAuthState(database: AuthDatabase = db()) {
    const client = await database.connect();

    try {
        await client.query("BEGIN");
        const sessions = await client.query(
            "DELETE FROM auth_sessions s WHERE expires_at<=now() OR last_seen_at<now()-interval '30 minutes' " +
                "OR EXISTS (SELECT 1 FROM app_users u WHERE u.id=s.user_id AND u.disabled_at IS NOT NULL)",
        );

        const events = await client.query(
            "DELETE FROM auth_logout_events WHERE expires_at<=now()",
        );
        await client.query("COMMIT");
        return {
            sessions: sessions.rowCount || 0,
            events: events.rowCount || 0,
        };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}
