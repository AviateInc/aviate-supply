import * as oidc from "openid-client";
import { z } from "zod";
import type { AuthSettings } from "./settings";
import { safeReturnTo } from "./settings";

const flowSchema = z.object({
    state: z.string(),
    nonce: z.string(),
    verifier: z.string(),
    returnTo: z.enum([
        "/",
        "/account",
        "/admin",
        "/admin/organizations",
        "/invite",
    ]),
});

export type AuthFlow = z.infer<typeof flowSchema>;
export const parseAuthFlow = (payload: unknown) => flowSchema.parse(payload);

const knownRoles = new Set([
    "customer",
    "buyer",
    "approver",
    "organization-admin",
    "support",
    "catalog",
    "fulfillment",
    "finance",
    "platform-admin",
]);

export function identityFromClaims(
    claims: oidc.IDToken | undefined,
    settings: AuthSettings,
) {
    if (
        !claims ||
        claims.iss !== settings.issuer ||
        typeof claims.sub !== "string" ||
        !claims.sub ||
        claims.sub.length > 255
    )
        throw new Error("Invalid identity");
    if (claims.email_verified !== true || typeof claims.email !== "string")
        throw new Error("Verified email required");

    const email = z.email().max(320).parse(claims.email);
    const roles = Array.isArray(claims.aviate_roles)
        ? claims.aviate_roles.filter(
              (role): role is string =>
                  typeof role === "string" && knownRoles.has(role),
          )
        : [];

    return {
        issuer: claims.iss,
        subject: claims.sub,
        email,
        name:
            typeof claims.name === "string" && claims.name.trim()
                ? claims.name.trim().slice(0, 255)
                : email,
        emailVerified: true,
        roles: [...new Set(["customer", ...roles])],
        tokenExpiresAt: new Date(claims.exp * 1000),
        sid: typeof claims.sid === "string" ? claims.sid : null,
    };
}

export type Identity = ReturnType<typeof identityFromClaims>;

// The issuer remains the public URL for JWT validation. Only transport is mapped
// when the Next.js container must reach Keycloak through the Docker network.
export function identityFetch(
    settings: AuthSettings,
): NonNullable<oidc.DiscoveryRequestOptions[typeof oidc.customFetch]> {
    return async (input, init) => {
        const url = new URL(input);

        if (url.origin !== new URL(settings.issuer).origin)
            throw new Error("Unapproved identity endpoint");
        const target = settings.internalOrigin
            ? new URL(url.pathname + url.search, settings.internalOrigin)
            : url;

        return fetch(target, {
            ...init,
            body:
                init.body instanceof Uint8Array
                    ? new Uint8Array(init.body).buffer
                    : init.body,
            signal: AbortSignal.timeout(7000),
            redirect: "error",
        });
    };
}

export async function discoverIdentity(settings: AuthSettings) {
    const config = await oidc.discovery(
        new URL(settings.issuer),
        settings.clientId,
        settings.clientSecret,
        undefined,
        {
            [oidc.customFetch]: identityFetch(settings),
            execute: settings.allowHttp
                ? [oidc.allowInsecureRequests, oidc.enableNonRepudiationChecks]
                : [oidc.enableNonRepudiationChecks],
            timeout: 7,
        },
    );

    for (const key of [
        "authorization_endpoint",
        "token_endpoint",
        "jwks_uri",
        "end_session_endpoint",
    ] as const) {
        const endpoint = config.serverMetadata()[key];

        if (
            endpoint &&
            new URL(endpoint).origin !== new URL(settings.issuer).origin
        )
            throw new Error("Unapproved identity metadata endpoint");
    }

    return config;
}

const configurations = new Map<
    string,
    { expires: number; promise: Promise<oidc.Configuration> }
>();

export async function identityConfiguration(settings: AuthSettings) {
    const key = JSON.stringify([
        settings.issuer,
        settings.clientId,
        settings.clientSecret,
        settings.internalOrigin,
    ]);
    let item = configurations.get(key);

    if (!item || item.expires < Date.now()) {
        item = {
            expires: Date.now() + 300_000,
            promise: discoverIdentity(settings),
        };
        configurations.set(key, item);
        item.promise.catch(() => configurations.delete(key));
    }

    return item.promise;
}

export async function beginLogin(
    settings: AuthSettings,
    returnTo: unknown,
    theme: unknown,
) {
    const config = await identityConfiguration(settings);
    const flow: AuthFlow = {
        state: oidc.randomState(),
        nonce: oidc.randomNonce(),
        verifier: oidc.randomPKCECodeVerifier(),
        returnTo: safeReturnTo(returnTo),
    };

    const url = oidc.buildAuthorizationUrl(config, {
        redirect_uri: `${settings.origin}/api/auth/callback`,
        response_type: "code",
        scope: "openid profile email",
        state: flow.state,
        nonce: flow.nonce,
        code_challenge: await oidc.calculatePKCECodeChallenge(flow.verifier),
        code_challenge_method: "S256",
        aviate_theme: theme === "dark" ? "dark" : "light",
    });

    return { url, flow };
}

export async function finishLogin(
    settings: AuthSettings,
    url: URL,
    flow: AuthFlow,
) {
    const config = await identityConfiguration(settings);
    const tokens = await oidc.authorizationCodeGrant(config, url, {
        pkceCodeVerifier: flow.verifier,
        expectedState: flow.state,
        expectedNonce: flow.nonce,
        idTokenExpected: true,
    });
    return { tokens, identity: identityFromClaims(tokens.claims(), settings) };
}

export async function refreshIdentity(
    settings: AuthSettings,
    refreshToken: string,
) {
    const config = await identityConfiguration(settings);
    const tokens = await oidc.refreshTokenGrant(config, refreshToken);
    return { tokens, identity: identityFromClaims(tokens.claims(), settings) };
}

export async function endLogin(settings: AuthSettings, refreshToken?: string) {
    const config = await identityConfiguration(settings);

    if (refreshToken) {
        try {
            await oidc.tokenRevocation(config, refreshToken, {
                token_type_hint: "refresh_token",
            });
        } catch {
            /* The local session is already revoked; provider logout still follows. */
        }
    }

    return oidc.buildEndSessionUrl(config, {
        client_id: settings.clientId,
        post_logout_redirect_uri: `${settings.origin}/signed-out`,
    });
}
