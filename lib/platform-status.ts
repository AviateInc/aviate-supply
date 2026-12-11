import { createClient } from "redis";
import { discoverIdentity } from "./auth/oidc";
import { authSettings } from "./auth/settings";
import { db } from "./db";

type DependencyStatus = "available" | "unavailable" | "not configured";
type Readiness = "ready" | "degraded" | "unavailable";

export type PlatformDependencies = {
    postgres: DependencyStatus;
    redis: DependencyStatus;
    keycloak: DependencyStatus;
};

export function platformReadiness(
    dependencies: PlatformDependencies,
    databaseRequired: boolean,
): Readiness {
    if (
        dependencies.postgres === "unavailable" ||
        (databaseRequired && dependencies.postgres === "not configured") ||
        dependencies.keycloak === "unavailable"
    )
        return "unavailable";
    return dependencies.redis === "unavailable" ? "degraded" : "ready";
}

async function checkDependency(
    configured: boolean,
    probe: () => Promise<unknown>,
): Promise<DependencyStatus> {
    if (!configured) return "not configured";
    try {
        await probe();
        return "available";
    } catch {
        return "unavailable";
    }
}

async function pingRedis(url: string) {
    const client = createClient({
        url,
        socket: { connectTimeout: 1500, reconnectStrategy: false },
    }).on("error", () => {});
    let deadline: ReturnType<typeof setTimeout> | undefined;
    try {
        await Promise.race([
            (async () => {
                await client.connect();
                if ((await client.ping()) !== "PONG")
                    throw new Error("Unexpected Redis reply");
            })(),
            new Promise<never>((_, reject) => {
                deadline = setTimeout(
                    () => reject(new Error("Redis probe timed out")),
                    2000,
                );
            }),
        ]);
    } finally {
        clearTimeout(deadline);
        if (client.isOpen) client.destroy();
    }
}

async function probePlatform() {
    const redisUrl = process.env.REDIS_URL;
    const authEnabled = process.env.AUTH_ENABLED === "true";
    const [postgres, redis, keycloak] = await Promise.all([
        checkDependency(Boolean(process.env.DATABASE_URL), () =>
            db().query("SELECT 1"),
        ),
        checkDependency(Boolean(redisUrl), () => pingRedis(redisUrl!)),
        checkDependency(authEnabled, async () => {
            const settings = authSettings();
            if (!settings)
                throw new Error("Identity configuration unavailable");
            await discoverIdentity(settings);
        }),
    ]);
    const dependencies = { postgres, redis, keycloak };
    const databaseRequired =
        authEnabled ||
        process.env.CATALOG_MODE === "live" ||
        process.env.SANDBOX_ORDERS_ENABLED === "true" ||
        process.env.PUNCHOUT_SANDBOX_ENABLED === "true";
    return {
        dependencies,
        status: platformReadiness(dependencies, databaseRequired),
        checkedAt: new Date(),
    };
}

// Share an in-flight check and briefly reuse the result to bound work from repeated readiness requests.
let cached:
    { expires: number; result: ReturnType<typeof probePlatform> } | undefined;

export function getPlatformStatus() {
    if (cached && Date.now() < cached.expires) return cached.result;
    const entry = { expires: Infinity, result: probePlatform() };
    cached = entry;
    void entry.result.then(
        () => {
            entry.expires = Date.now() + 5000;
        },
        () => {
            if (cached === entry) cached = undefined;
        },
    );
    return entry.result;
}
