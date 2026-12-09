import { test } from "node:test";
import assert from "node:assert/strict";
import {
    createServer,
    type IncomingMessage,
    type ServerResponse,
} from "node:http";
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import { createHash } from "node:crypto";
import {
    authSettings,
    safeReturnTo,
    type AuthSettings,
} from "../lib/auth/settings";
import {
    decryptAuth,
    encryptAuth,
    newSessionToken,
    sessionTokenHash,
} from "../lib/auth/crypto";
import {
    beginLogin,
    discoverIdentity,
    finishLogin,
    identityFromClaims,
    parseAuthFlow,
    refreshIdentity,
} from "../lib/auth/oidc";
import {
    hasAccountRole,
    hasOrganizationRole,
    type AccountSession,
} from "../lib/auth/session";

const fixtureEnvironment = {
    AUTH_ENABLED: "true",
    APP_ORIGIN: "http://localhost:3000",
    KEYCLOAK_ISSUER: "http://127.0.0.1:8080/realms/test",
    KEYCLOAK_CLIENT_ID: "aviate-supply-web",
    KEYCLOAK_CLIENT_SECRET: "fixture-client-secret",
    AUTH_SECRET: "fixture-encryption-key-with-more-than-32-characters",
    KEYCLOAK_ALLOW_HTTP: "true",
};

test("identity configuration is explicit and rejects unsafe HTTP/public URLs", () => {
    assert.equal(authSettings({}), null);
    assert.ok(authSettings(fixtureEnvironment));
    assert.throws(() =>
        authSettings({ ...fixtureEnvironment, AUTH_SECRET: "short" }),
    );
    assert.throws(() =>
        authSettings({ ...fixtureEnvironment, KEYCLOAK_ALLOW_HTTP: "false" }),
    );
    assert.throws(() =>
        authSettings({
            ...fixtureEnvironment,
            KEYCLOAK_ISSUER: "http://identity.example/realms/test",
        }),
    );
    assert.throws(() =>
        authSettings({
            ...fixtureEnvironment,
            APP_ORIGIN: "http://localhost:3000/path",
        }),
    );
    assert.throws(() =>
        authSettings({
            ...fixtureEnvironment,
            KEYCLOAK_ISSUER: "https://name:password@identity.example/realm",
        }),
    );
});

test("login return destinations cannot redirect outside the app or into APIs", () => {
    assert.equal(safeReturnTo("/"), "/");
    for (const target of [
        "https://unapproved.example",
        "//unapproved.example",
        "/api/auth/callback",
        "/\\unapproved.example",
        undefined,
    ])
        assert.equal(safeReturnTo(target), "/account");
    assert.throws(() =>
        parseAuthFlow({
            state: "s",
            nonce: "n",
            verifier: "v",
            returnTo: "https://unapproved.example",
        }),
    );
});

test("encrypted state rejects tampering, expiry, a wrong key and cross-purpose reuse", async () => {
    const secret = fixtureEnvironment.AUTH_SECRET;
    const encrypted = await encryptAuth(
        { state: "fixture-state" },
        secret,
        "login-flow",
        60,
    );
    assert.ok(!encrypted.includes("fixture-state"));
    assert.equal(
        (await decryptAuth(encrypted, secret, "login-flow")).state,
        "fixture-state",
    );
    await assert.rejects(decryptAuth(encrypted, secret, "session-tokens"));
    await assert.rejects(
        decryptAuth(
            encrypted,
            "another-fixture-secret-32-characters",
            "login-flow",
        ),
    );
    const parts = encrypted.split(".");
    parts[3] = (parts[3][0] === "A" ? "B" : "A") + parts[3].slice(1);
    await assert.rejects(decryptAuth(parts.join("."), secret, "login-flow"));
    await assert.rejects(
        decryptAuth(
            await encryptAuth({}, secret, "login-flow", -60),
            secret,
            "login-flow",
        ),
    );
    const token = newSessionToken();
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert.notEqual(sessionTokenHash(token), token);
});

test("authorization helpers require explicit application role and organization membership", () => {
    const session: AccountSession = {
        user: {
            id: "u",
            name: "User",
            email: "user@example.com",
            emailVerified: true,
        },
        roles: ["customer"],
        organizations: [{ id: "org-1", name: "Organization", role: "buyer" }],
    };
    assert.equal(hasAccountRole(session, "platform-admin"), false);
    assert.equal(hasAccountRole(null, "customer"), false);
    assert.equal(hasOrganizationRole(session, "org-1", ["buyer"]), true);
    assert.equal(hasOrganizationRole(session, "org-2", ["buyer"]), false);
    assert.equal(
        hasOrganizationRole(session, "org-1", ["organization-admin"]),
        false,
    );
});

test("OIDC protocol regression against a signed mock provider", async (t) => {
    const keys = await generateKeyPair("RS256");
    const wrongKeys = await generateKeyPair("RS256");
    const publicJwk = {
        ...(await exportJWK(keys.publicKey)),
        kid: "fixture-key",
        alg: "RS256",
        use: "sig",
    };
    const pending = new Map<
        string,
        { challenge: string; nonce: string; override: Record<string, unknown> }
    >();
    let issuer = "";
    let wrongSignature = false;
    let metadataIssuer: string | undefined;
    let tokenRequests = 0;
    const reply = (res: ServerResponse, body: unknown, status = 200) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
    };
    async function signedToken(
        nonce: string | undefined,
        override: Record<string, unknown> = {},
    ) {
        return new SignJWT({
            email: "buyer@example.com",
            email_verified: true,
            name: "Test Buyer",
            aviate_roles: ["customer", "unknown-role"],
            realm_access: { roles: ["platform-admin"] },
            ...(nonce ? { nonce } : {}),
            ...override,
        })
            .setProtectedHeader({ alg: "RS256", kid: "fixture-key" })
            .setIssuer(issuer)
            .setAudience("aviate-supply-web")
            .setSubject("immutable-user-1")
            .setIssuedAt()
            .setExpirationTime((override.exp as number) || "5m")
            .sign(wrongSignature ? wrongKeys.privateKey : keys.privateKey);
    }
    async function handle(req: IncomingMessage, res: ServerResponse) {
        const url = new URL(req.url!, issuer);
        if (url.pathname.endsWith("/.well-known/openid-configuration"))
            return reply(res, {
                issuer: metadataIssuer || issuer,
                authorization_endpoint: issuer + "/auth",
                token_endpoint: issuer + "/token",
                jwks_uri: issuer + "/certs",
                end_session_endpoint: issuer + "/logout",
                revocation_endpoint: issuer + "/revoke",
                response_types_supported: ["code"],
                grant_types_supported: ["authorization_code", "refresh_token"],
                subject_types_supported: ["public"],
                id_token_signing_alg_values_supported: ["RS256"],
                token_endpoint_auth_methods_supported: ["client_secret_post"],
                code_challenge_methods_supported: ["S256"],
                authorization_response_iss_parameter_supported: true,
            });
        if (url.pathname.endsWith("/certs"))
            return reply(res, { keys: [publicJwk] });
        if (url.pathname.endsWith("/token")) {
            tokenRequests++;
            let body = "";
            for await (const chunk of req) body += chunk;
            const form = new URLSearchParams(body);
            if (
                form.get("client_secret") !==
                fixtureEnvironment.KEYCLOAK_CLIENT_SECRET
            )
                return reply(res, { error: "invalid_client" }, 401);
            if (form.get("grant_type") === "refresh_token")
                return reply(res, {
                    access_token: "fixture-access",
                    refresh_token: "fixture-refresh-2",
                    token_type: "Bearer",
                    expires_in: 300,
                    id_token: await signedToken(undefined),
                });
            const record = pending.get(form.get("code") || "");
            pending.delete(form.get("code") || "");
            const challenge = createHash("sha256")
                .update(form.get("code_verifier") || "")
                .digest("base64url");
            if (!record || challenge !== record.challenge)
                return reply(res, { error: "invalid_grant" }, 400);
            return reply(res, {
                access_token: "fixture-access",
                refresh_token: "fixture-refresh",
                token_type: "Bearer",
                expires_in: 300,
                scope: "openid profile email",
                id_token: await signedToken(record.nonce, record.override),
            });
        }
        reply(res, { error: "not_found" }, 404);
    }
    const server = createServer((req, res) => {
        handle(req, res).catch(() =>
            reply(res, { error: "fixture_error" }, 500),
        );
    });
    await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", resolve),
    );
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    issuer = `http://127.0.0.1:${address.port}/realms/test`;
    const settings = authSettings({
        ...fixtureEnvironment,
        KEYCLOAK_ISSUER: issuer,
    }) as AuthSettings;
    async function transaction(override: Record<string, unknown> = {}) {
        const { url, flow } = await beginLogin(settings, "/account", "dark");
        const code = crypto.randomUUID();
        pending.set(code, {
            challenge: url.searchParams.get("code_challenge")!,
            nonce: url.searchParams.get("nonce")!,
            override,
        });
        const callback = new URL("/api/auth/callback", settings.origin);
        callback.search = new URLSearchParams({
            code,
            state: flow.state,
            iss: issuer,
        }).toString();
        return { url, flow, callback };
    }
    try {
        await t.test(
            "valid signed login validates PKCE, state, nonce and identity",
            async () => {
                const { url, flow, callback } = await transaction();
                assert.equal(
                    url.searchParams.get("code_challenge_method"),
                    "S256",
                );
                assert.equal(url.searchParams.get("aviate_theme"), "dark");
                const { identity } = await finishLogin(
                    settings,
                    callback,
                    flow,
                );
                assert.equal(identity.subject, "immutable-user-1");
                assert.deepEqual(identity.roles, ["customer"]);
                await assert.rejects(finishLogin(settings, callback, flow));
            },
        );
        await t.test(
            "state mismatch is rejected before token exchange",
            async () => {
                const { flow, callback } = await transaction();
                callback.searchParams.set("state", "unapproved-state");
                const before = tokenRequests;
                await assert.rejects(finishLogin(settings, callback, flow));
                assert.equal(tokenRequests, before);
            },
        );
        await t.test(
            "wrong verifier, nonce, audience, signature and expired token are rejected",
            async () => {
                let tx = await transaction();
                await assert.rejects(
                    finishLogin(settings, tx.callback, {
                        ...tx.flow,
                        verifier: "incorrect-verifier",
                    }),
                );
                tx = await transaction({ nonce: "incorrect-nonce" });
                await assert.rejects(
                    finishLogin(settings, tx.callback, tx.flow),
                );
                tx = await transaction();
                await assert.rejects(
                    finishLogin(
                        { ...settings, clientId: "unapproved-client" },
                        tx.callback,
                        tx.flow,
                    ),
                );
                tx = await transaction();
                wrongSignature = true;
                try {
                    await assert.rejects(
                        finishLogin(settings, tx.callback, tx.flow),
                    );
                } finally {
                    wrongSignature = false;
                }
                tx = await transaction({
                    exp: Math.floor(Date.now() / 1000) - 120,
                });
                await assert.rejects(
                    finishLogin(settings, tx.callback, tx.flow),
                );
            },
        );
        await t.test(
            "unverified email cannot create an application identity",
            async () => {
                const tx = await transaction({ email_verified: false });
                await assert.rejects(
                    finishLogin(settings, tx.callback, tx.flow),
                );
            },
        );
        await t.test("refresh validates the renewed identity", async () => {
            const result = await refreshIdentity(settings, "fixture-refresh");
            assert.equal(result.identity.subject, "immutable-user-1");
            assert.equal(result.tokens.refresh_token, "fixture-refresh-2");
        });
        await t.test("discovery issuer mismatch fails closed", async () => {
            metadataIssuer = "https://unapproved.example/realm";
            try {
                await assert.rejects(discoverIdentity(settings));
            } finally {
                metadataIssuer = undefined;
            }
        });
        await t.test("identity mapping rejects missing/foreign claims", () => {
            assert.throws(() => identityFromClaims(undefined, settings));
        });
    } finally {
        server.closeAllConnections();
        await new Promise<void>((resolve, reject) =>
            server.close((error) => (error ? reject(error) : resolve())),
        );
    }
});
