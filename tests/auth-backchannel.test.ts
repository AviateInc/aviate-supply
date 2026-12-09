import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPair, exportJWK, createLocalJWKSet, SignJWT } from "jose";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import {
    applyBackchannelLogout,
    cleanupAuthState,
    verifyLogoutToken,
} from "../lib/auth/backchannel";
import { authSettings } from "../lib/auth/settings";
import {
    createAccountSession,
    readAccountSession,
    type AuthDatabase,
} from "../lib/auth/session";
import type { Identity } from "../lib/auth/oidc";

const settings = authSettings({
    AUTH_ENABLED: "true",
    APP_ORIGIN: "http://localhost:3000",
    KEYCLOAK_ISSUER: "http://localhost:8080/realms/fixture",
    KEYCLOAK_CLIENT_ID: "aviate-supply-web",
    KEYCLOAK_CLIENT_SECRET: "fixture-secret",
    AUTH_SECRET: "fixture-strong-secret-at-least-thirty-two-characters",
    KEYCLOAK_ALLOW_HTTP: "true",
})!;

test("logout tokens require the correct signature, issuer, audience, event, age and identifiers", async () => {
    const keys = await generateKeyPair("RS256");
    const wrongKeys = await generateKeyPair("RS256");
    const jwks = createLocalJWKSet({
        keys: [
            {
                ...(await exportJWK(keys.publicKey)),
                kid: "fixture-key",
                alg: "RS256",
            },
        ],
    });
    const base = {
        iss: settings.issuer,
        aud: settings.clientId,
        iat: Math.floor(Date.now() / 1000),
        jti: "logout-fixture",
        sid: "session-one",
        events: { "http://schemas.openid.net/event/backchannel-logout": {} },
    };
    async function sign(
        overrides: Record<string, unknown> = {},
        wrong = false,
    ) {
        return new SignJWT({ ...base, ...overrides })
            .setProtectedHeader({
                alg: "RS256",
                kid: "fixture-key",
                typ: "logout+jwt",
            })
            .sign(wrong ? wrongKeys.privateKey : keys.privateKey);
    }

    assert.equal(
        (await verifyLogoutToken(await sign(), settings, jwks)).sid,
        "session-one",
    );

    const invalid: Record<string, unknown>[] = [
        { iss: "https://unapproved.example" },
        { aud: "other-client" },
        { nonce: "login-nonce" },
        { events: {} },
        {
            events: {
                "http://schemas.openid.net/event/backchannel-logout": [],
            },
        },
        { sid: undefined, sub: undefined },
        { sid: 12 },
        { jti: "" },
        { iat: base.iat - 300 },
        { iat: base.iat + 300 },
        { exp: base.iat - 120 },
    ];

    for (const claims of invalid)
        await assert.rejects(
            verifyLogoutToken(await sign(claims), settings, jwks),
        );
    await assert.rejects(
        verifyLogoutToken(await sign({}, true), settings, jwks),
    );
    assert.equal(
        (
            await verifyLogoutToken(
                await sign({ sid: undefined, sub: "subject-one" }),
                settings,
                jwks,
            )
        ).sub,
        "subject-one",
    );
});

test("PostgreSQL logout is issuer/session scoped, replay safe, and cleanup preserves active sessions", async () => {
    const pg = new PGlite();
    const query = async (text: string, values?: unknown[]) => {
        const result = await pg.query(text, values);
        return {
            rows: result.rows,
            rowCount: result.affectedRows ?? result.rows.length,
        };
    };

    const database = {
        query,
        connect: async () => ({ query, release() {} }),
    } as unknown as AuthDatabase;
    const identity: Identity = {
        issuer: settings.issuer,
        subject: "subject-one",
        email: "fixture@example.invalid",
        name: "Fixture",
        emailVerified: true,
        roles: ["customer"],
        tokenExpiresAt: new Date(Date.now() + 300000),
        sid: "session-one",
    };
    const tokens = {
        access_token: "fixture-access",
        token_type: "bearer" as const,
        id_token: "fixture-id",
        refresh_token: "fixture-refresh",
        expires_in: 300,
    };

    try {
        for (const name of [
            "001-foundation.sql",
            "002-identity.sql",
            "003-backchannel-logout.sql",
        ]) {
            await pg.exec(
                await readFile(
                    new URL("../db/" + name, import.meta.url),
                    "utf8",
                ),
            );
        }

        const one = await createAccountSession(
            settings,
            identity,
            tokens,
            undefined,
            database,
        );
        const two = await createAccountSession(
            settings,
            { ...identity, sid: "session-two" },
            tokens,
            undefined,
            database,
        );
        const otherIssuer = await createAccountSession(
            settings,
            { ...identity, issuer: "https://other-issuer.example" },
            tokens,
            undefined,
            database,
        );
        const event = {
            iss: settings.issuer,
            jti: "event-one",
            iat: Math.floor(Date.now() / 1000),
            sid: "session-one",
            sub: "subject-one",
        };
        const mismatch = await applyBackchannelLogout(
            { ...event, jti: "mismatch", sub: "other-subject" },
            database,
        );

        assert.equal(mismatch.revoked, 0);
        assert.equal(
            (await applyBackchannelLogout(event, database)).revoked,
            1,
        );
        assert.equal(await readAccountSession(settings, one, database), null);
        assert.ok(await readAccountSession(settings, two, database));
        assert.ok(await readAccountSession(settings, otherIssuer, database));

        const replacement = await createAccountSession(
            settings,
            identity,
            tokens,
            undefined,
            database,
        );
        assert.equal(
            (await applyBackchannelLogout(event, database)).replayed,
            true,
        );
        assert.ok(await readAccountSession(settings, replacement, database));
        assert.equal(
            (
                await applyBackchannelLogout(
                    {
                        iss: settings.issuer,
                        jti: "subject-event",
                        iat: event.iat,
                        sub: identity.subject,
                    },
                    database,
                )
            ).revoked,
            2,
        );
        assert.ok(await readAccountSession(settings, otherIssuer, database));

        await pg.query(
            "UPDATE auth_logout_events SET expires_at=now()-interval '1 minute'",
        );
        await createAccountSession(
            settings,
            identity,
            tokens,
            undefined,
            database,
        );
        await pg.query(
            "UPDATE auth_sessions SET expires_at=now()-interval '1 minute' WHERE user_id IN (SELECT id FROM app_users WHERE issuer=$1)",
            [settings.issuer],
        );
        const removed = await cleanupAuthState(database);
        assert.equal(removed.sessions, 1);
        assert.equal(removed.events, 3);
        assert.ok(await readAccountSession(settings, otherIssuer, database));
    } finally {
        await pg.close();
    }
});
