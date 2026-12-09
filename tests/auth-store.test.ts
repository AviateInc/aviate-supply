import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import {
    createAccountSession,
    readAccountSession,
    revokeAccountSession,
    type AuthDatabase,
} from "../lib/auth/session";
import { authSettings } from "../lib/auth/settings";
import { decryptAuth, sessionTokenHash } from "../lib/auth/crypto";
import type { Identity } from "../lib/auth/oidc";

// A real in-process PostgreSQL engine verifies migrations and the repository's
// parameterized SQL. It does not stand in for Docker/network acceptance.
test("PostgreSQL identity and durable session lifecycle", async (t) => {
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
    const settings = authSettings({
        AUTH_ENABLED: "true",
        APP_ORIGIN: "http://localhost:3000",
        KEYCLOAK_ISSUER: "http://127.0.0.1:8080/realms/fixture",
        KEYCLOAK_CLIENT_ID: "aviate-supply-web",
        KEYCLOAK_CLIENT_SECRET: "fixture-client-secret",
        AUTH_SECRET: "fixture-server-encryption-secret-at-least-32-characters",
        KEYCLOAK_ALLOW_HTTP: "true",
    })!;
    const identity: Identity = {
        issuer: settings.issuer,
        subject: "subject-one",
        email: "buyer@example.com",
        name: "Test Buyer",
        emailVerified: true,
        roles: ["customer"],
        tokenExpiresAt: new Date(Date.now() + 300_000),
        sid: "provider-session-one",
    };
    const tokens = {
        access_token: "fixture-access-token",
        token_type: "bearer" as const,
        expires_in: 300,
        id_token: "fixture-id-token",
        refresh_token: "fixture-refresh-token",
    };
    let activeToken = "";
    try {
        await pg.exec(
            await readFile(
                new URL("../db/001-foundation.sql", import.meta.url),
                "utf8",
            ),
        );
        await pg.exec(
            await readFile(
                new URL("../db/002-identity.sql", import.meta.url),
                "utf8",
            ),
        );
        await t.test(
            "stores only a token hash and encrypted provider tokens",
            async () => {
                activeToken = await createAccountSession(
                    settings,
                    identity,
                    tokens,
                    undefined,
                    database,
                );
                const result = await pg.query<{
                    token_hash: string;
                    encrypted_tokens: string;
                }>("SELECT token_hash,encrypted_tokens FROM auth_sessions");
                assert.equal(
                    result.rows[0].token_hash,
                    sessionTokenHash(activeToken),
                );
                assert.notEqual(result.rows[0].token_hash, activeToken);
                assert.ok(
                    !result.rows[0].encrypted_tokens.includes(
                        tokens.refresh_token,
                    ),
                );
                assert.equal(
                    (
                        await decryptAuth(
                            result.rows[0].encrypted_tokens,
                            settings.secret,
                            "session-tokens",
                        )
                    ).refreshToken,
                    tokens.refresh_token,
                );
                const session = await readAccountSession(
                    settings,
                    activeToken,
                    database,
                );
                assert.equal(session?.user.email, identity.email);
                assert.deepEqual(session?.organizations, []);
                assert.deepEqual(session?.roles, ["customer"]);
            },
        );
        await t.test(
            "organization access is explicit and does not include another organization",
            async () => {
                const user = (await readAccountSession(
                    settings,
                    activeToken,
                    database,
                ))!.user;
                const organizations = await pg.query<{ id: string }>(
                    "INSERT INTO organizations (name,kind) VALUES ('Organization One','buyer'),('Organization Two','buyer') RETURNING id",
                );
                await pg.query(
                    "INSERT INTO organization_memberships (user_id,organization_id,role) VALUES ($1,$2,'buyer')",
                    [user.id, organizations.rows[0].id],
                );
                const session = await readAccountSession(
                    settings,
                    activeToken,
                    database,
                );
                assert.equal(session?.organizations.length, 1);
                assert.equal(
                    session?.organizations[0].id,
                    organizations.rows[0].id,
                );
            },
        );
        await t.test(
            "new sign-in rotates the session and reuses immutable issuer/subject identity",
            async () => {
                const previous = activeToken;
                activeToken = await createAccountSession(
                    settings,
                    { ...identity, email: "updated@example.com" },
                    tokens,
                    previous,
                    database,
                );
                assert.notEqual(activeToken, previous);
                assert.equal(
                    await readAccountSession(settings, previous, database),
                    null,
                );
                assert.equal(
                    (await readAccountSession(settings, activeToken, database))
                        ?.user.email,
                    "updated@example.com",
                );
                assert.equal(
                    (await pg.query("SELECT id FROM app_users")).rows.length,
                    1,
                );
            },
        );
        await t.test(
            "a second issuer/subject with the same email is a different identity",
            async () => {
                await createAccountSession(
                    settings,
                    {
                        ...identity,
                        subject: "subject-two",
                        email: "updated@example.com",
                    },
                    tokens,
                    undefined,
                    database,
                );
                assert.equal(
                    (await pg.query("SELECT id FROM app_users")).rows.length,
                    2,
                );
            },
        );
        await t.test(
            "local account suspension blocks existing sessions and new sign-in",
            async () => {
                const user = (await readAccountSession(
                    settings,
                    activeToken,
                    database,
                ))!.user;
                await pg.query(
                    "UPDATE app_users SET disabled_at=now() WHERE id=$1",
                    [user.id],
                );
                assert.equal(
                    await readAccountSession(settings, activeToken, database),
                    null,
                );
                await assert.rejects(
                    createAccountSession(
                        settings,
                        identity,
                        tokens,
                        undefined,
                        database,
                    ),
                );
                await pg.query(
                    "UPDATE app_users SET disabled_at=NULL WHERE id=$1",
                    [user.id],
                );
            },
        );
        await t.test(
            "absolute expiry, idle expiry and unrefreshable credentials fail closed",
            async () => {
                let token = await createAccountSession(
                    settings,
                    identity,
                    tokens,
                    undefined,
                    database,
                );
                await pg.query(
                    "UPDATE auth_sessions SET expires_at=now()-interval '1 minute' WHERE token_hash=$1",
                    [sessionTokenHash(token)],
                );
                assert.equal(
                    await readAccountSession(settings, token, database),
                    null,
                );
                token = await createAccountSession(
                    settings,
                    identity,
                    tokens,
                    undefined,
                    database,
                );
                await pg.query(
                    "UPDATE auth_sessions SET last_seen_at=now()-interval '31 minutes' WHERE token_hash=$1",
                    [sessionTokenHash(token)],
                );
                assert.equal(
                    await readAccountSession(settings, token, database),
                    null,
                );
                token = await createAccountSession(
                    settings,
                    identity,
                    { ...tokens, refresh_token: undefined },
                    undefined,
                    database,
                );
                await pg.query(
                    "UPDATE auth_sessions SET token_expires_at=now()-interval '1 minute' WHERE token_hash=$1",
                    [sessionTokenHash(token)],
                );
                assert.equal(
                    await readAccountSession(settings, token, database),
                    null,
                );
            },
        );
        await t.test(
            "logout revokes the server session and invalid cookies cannot authenticate",
            async () => {
                activeToken = await createAccountSession(
                    settings,
                    identity,
                    tokens,
                    undefined,
                    database,
                );
                assert.ok(await revokeAccountSession(activeToken, database));
                assert.equal(
                    await readAccountSession(settings, activeToken, database),
                    null,
                );
                assert.equal(
                    await readAccountSession(
                        settings,
                        "unapproved-cookie",
                        database,
                    ),
                    null,
                );
            },
        );
    } finally {
        await pg.close();
    }
});
