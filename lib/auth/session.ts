import type { Pool } from "pg";
import { cookies } from "next/headers";
import { db } from "../db";
import {
    decryptAuth,
    encryptAuth,
    newSessionToken,
    sessionTokenHash,
} from "./crypto";
import {
    authSettings,
    idleLifetimeSeconds,
    sessionCookie,
    sessionLifetimeSeconds,
    type AuthSettings,
} from "./settings";
import { refreshIdentity, type Identity } from "./oidc";
import type { TokenEndpointResponse } from "openid-client";

export type AuthDatabase = Pick<Pool, "connect" | "query">;

export type AccountSession = {
    user: { id: string; name: string; email: string; emailVerified: boolean };
    roles: string[];
    organizations: { id: string; name: string; role: string }[];
};

async function encryptedTokens(
    settings: AuthSettings,
    tokens: TokenEndpointResponse,
    previousRefreshToken?: string,
) {
    return encryptAuth(
        {
            idToken: tokens.id_token,
            refreshToken: tokens.refresh_token || previousRefreshToken,
        },
        settings.secret,
        "session-tokens",
        sessionLifetimeSeconds,
    );
}

export async function createAccountSession(
    settings: AuthSettings,
    identity: Identity,
    tokens: TokenEndpointResponse,
    previousToken?: string,
    database: AuthDatabase = db(),
) {
    const client = await database.connect();
    const token = newSessionToken();

    try {
        await client.query("BEGIN");
        if (previousToken)
            await client.query(
                "DELETE FROM auth_sessions WHERE token_hash=$1",
                [sessionTokenHash(previousToken)],
            );

        const result = await client.query(
            `
            INSERT INTO app_users (issuer,subject,email,display_name,email_verified)
            VALUES ($1,$2,$3,$4,true) ON CONFLICT (issuer,subject) DO UPDATE SET
            email=EXCLUDED.email,display_name=EXCLUDED.display_name,email_verified=true,updated_at=now()
            WHERE app_users.disabled_at IS NULL RETURNING id
            `,
            [identity.issuer, identity.subject, identity.email, identity.name],
        );

        if (!result.rowCount) throw new Error("Account disabled");
        const tokenExpiry = new Date(
            Math.min(
                identity.tokenExpiresAt.getTime(),
                Date.now() + (tokens.expires_in || 300) * 1000,
            ),
        );
        await client.query(
            `
            INSERT INTO auth_sessions (token_hash,user_id,encrypted_tokens,roles,oidc_sid,token_expires_at,expires_at)
            VALUES ($1,$2,$3,$4,$5,$6,now()+interval '8 hours')
            `,
            [
                sessionTokenHash(token),
                result.rows[0].id,
                await encryptedTokens(settings, tokens),
                identity.roles,
                identity.sid,
                tokenExpiry,
            ],
        );

        await client.query("COMMIT");
        return token;
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

export async function currentAccount(): Promise<AccountSession | null> {
    // Session checks must run at request time, including when auth is only enabled
    // in the runtime container. Otherwise the build can cache a sign-in redirect.
    const token = (await cookies()).get(sessionCookie)?.value;
    const settings = authSettings();
    if (!settings) return null;
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    return readAccountSession(settings, token);
}

export async function readAccountSession(
    settings: AuthSettings,
    token: string,
    database: AuthDatabase = db(),
): Promise<AccountSession | null> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const client = await database.connect();

    try {
        await client.query("BEGIN");
        const result = await client.query(
            `
            SELECT s.*,u.issuer,u.subject,u.email,u.display_name,u.email_verified,u.disabled_at
            FROM auth_sessions s JOIN app_users u ON u.id=s.user_id WHERE s.token_hash=$1 FOR UPDATE OF s
            `,
            [sessionTokenHash(token)],
        );

        const row = result.rows[0];

        if (!row) {
            await client.query("COMMIT");
            return null;
        }

        if (
            row.disabled_at ||
            new Date(row.expires_at).getTime() <= Date.now() ||
            new Date(row.last_seen_at).getTime() <
                Date.now() - idleLifetimeSeconds * 1000
        ) {
            await client.query(
                "DELETE FROM auth_sessions WHERE token_hash=$1",
                [sessionTokenHash(token)],
            );
            await client.query("COMMIT");
            return null;
        }

        if (new Date(row.token_expires_at).getTime() <= Date.now() + 15_000) {
            try {
                const previous = await decryptAuth(
                    row.encrypted_tokens,
                    settings.secret,
                    "session-tokens",
                );

                if (typeof previous.refreshToken !== "string")
                    throw new Error("Sign-in expired");
                const { tokens, identity } = await refreshIdentity(
                    settings,
                    previous.refreshToken,
                );

                if (
                    identity.subject !== row.subject ||
                    identity.issuer !== row.issuer
                )
                    throw new Error("Identity changed");

                row.roles = identity.roles;
                row.email = identity.email;
                row.display_name = identity.name;

                await client.query(
                    "UPDATE app_users SET email=$1,display_name=$2,email_verified=true,updated_at=now() WHERE id=$3",
                    [identity.email, identity.name, row.user_id],
                );
                await client.query(
                    "UPDATE auth_sessions SET encrypted_tokens=$1,roles=$2,oidc_sid=$3,token_expires_at=$4 WHERE token_hash=$5",
                    [
                        await encryptedTokens(
                            settings,
                            tokens,
                            previous.refreshToken,
                        ),
                        identity.roles,
                        identity.sid,
                        new Date(
                            Math.min(
                                identity.tokenExpiresAt.getTime(),
                                Date.now() + (tokens.expires_in || 300) * 1000,
                            ),
                        ),
                        sessionTokenHash(token),
                    ],
                );
            } catch {
                await client.query(
                    "DELETE FROM auth_sessions WHERE token_hash=$1",
                    [sessionTokenHash(token)],
                );
                await client.query("COMMIT");
                return null;
            }
        }

        const memberships = await client.query(
            `
            SELECT o.id,o.name,m.role FROM organization_memberships m
            JOIN organizations o ON o.id=m.organization_id WHERE m.user_id=$1 ORDER BY o.name
            `,
            [row.user_id],
        );

        await client.query(
            "UPDATE auth_sessions SET last_seen_at=now() WHERE token_hash=$1",
            [sessionTokenHash(token)],
        );
        await client.query("COMMIT");

        return {
            user: {
                id: row.user_id,
                name: row.display_name,
                email: row.email,
                emailVerified: row.email_verified,
            },
            roles: row.roles,
            organizations: memberships.rows,
        };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

export async function revokeAccountSession(
    token: string,
    database: AuthDatabase = db(),
) {
    const result = await database.query(
        "DELETE FROM auth_sessions WHERE token_hash=$1 RETURNING encrypted_tokens",
        [sessionTokenHash(token)],
    );
    return result.rows[0]?.encrypted_tokens as string | undefined;
}

export function hasAccountRole(session: AccountSession | null, role: string) {
    return session?.roles.includes(role) === true;
}

export function hasOrganizationRole(
    session: AccountSession | null,
    organizationId: string,
    roles: string[],
) {
    return (
        session?.organizations.some(
            (organization) =>
                organization.id === organizationId &&
                roles.includes(organization.role),
        ) === true
    );
}
