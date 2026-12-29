export type AuthSettings = {
    origin: string;
    issuer: string;
    clientId: string;
    clientSecret: string;
    secret: string;
    allowHttp: boolean;
    internalOrigin?: string;
};

const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function authSettings(
    env: Record<string, string | undefined> = process.env,
): AuthSettings | null {
    if (env.AUTH_ENABLED !== "true") return null;

    const required = (name: string) => {
        const value = env[name];
        if (!value || value.startsWith("replace-"))
            throw new Error(`Authentication configuration missing: ${name}`);
        return value;
    };

    const origin = new URL(required("APP_ORIGIN"));
    const issuer = new URL(required("KEYCLOAK_ISSUER"));
    const allowHttp = env.KEYCLOAK_ALLOW_HTTP === "true";

    for (const url of [origin, issuer]) {
        if (url.username || url.password || url.search || url.hash)
            throw new Error("Invalid authentication URL");
        if (
            url.protocol !== "https:" &&
            !(
                allowHttp &&
                url.protocol === "http:" &&
                loopback.has(url.hostname)
            )
        ) {
            throw new Error(
                "Authentication requires HTTPS; HTTP is limited to explicitly enabled loopback development",
            );
        }
    }

    if (origin.pathname !== "/")
        throw new Error("APP_ORIGIN must not include a path");
    const secret = required("AUTH_SECRET");

    if (secret.length < 32)
        throw new Error(
            "AUTH_SECRET must contain at least 32 random characters",
        );

    let internalOrigin: string | undefined;

    if (env.KEYCLOAK_INTERNAL_ORIGIN) {
        const internal = new URL(env.KEYCLOAK_INTERNAL_ORIGIN);

        if (
            internal.username ||
            internal.password ||
            internal.pathname !== "/" ||
            internal.search ||
            internal.hash ||
            !["https:", "http:"].includes(internal.protocol)
        ) {
            throw new Error("Invalid internal identity origin");
        }

        internalOrigin = internal.origin;
    }

    return {
        origin: origin.origin,
        issuer: issuer.href.replace(/\/$/, ""),
        clientId: required("KEYCLOAK_CLIENT_ID"),
        clientSecret: required("KEYCLOAK_CLIENT_SECRET"),
        secret,
        allowHttp,
        internalOrigin,
    };
}

export function authConfigured() {
    try {
        return authSettings() !== null;
    } catch {
        return false;
    }
}

export const authReturnPaths = [
    "/",
    "/account",
    "/admin",
    "/admin/organizations",
    "/admin/sandbox-orders",
    "/admin/staples-reconciliation",
    "/admin/staples-catalog",
    "/admin/platform-status",
    "/admin/finance",
    "/admin/analytics",
    "/invite",
    "/account/addresses",
    "/account/contact",
    "/account/orders",
    "/account/shopping",
    "/checkout",
] as const;

export function safeReturnTo(value: unknown) {
    if (
        typeof value === "string" &&
        /^\/catalog\/[A-Za-z0-9][A-Za-z0-9_.~-]{0,99}(?:\?organization=(?:public|[0-9a-fA-F-]{36}))?$/.test(
            value,
        ) &&
        !/[\r\n]/.test(value)
    )
        return value;
    return authReturnPaths.find((path) => path === value) ?? "/account";
}

export const sessionCookie = "aviate-session";
export const flowCookie = "aviate-auth-flow";
export const sessionLifetimeSeconds = 8 * 60 * 60;
export const idleLifetimeSeconds = 30 * 60;
export const cookieOptions = (settings: AuthSettings) => ({
    httpOnly: true,
    secure: settings.origin.startsWith("https:"),
    sameSite: "lax" as const,
    path: "/",
});
