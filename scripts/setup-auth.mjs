import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { parseEnv } from "node:util";

const root = new URL("../", import.meta.url);

async function read(name) {
    try {
        return await readFile(new URL(name, root), "utf8");
    } catch (error) {
        if (error.code === "ENOENT") return "";
        throw error;
    }
}

const dockerText = await read(".env");
const localText = await read(".env.local");
const docker = parseEnv(dockerText);
const local = parseEnv(localText);
const valid = (value) => value && !value.startsWith("replace-");
const choose = (name, fallback) =>
    valid(local[name])
        ? local[name]
        : valid(docker[name])
          ? docker[name]
          : fallback;
const random = () => randomBytes(32).toString("base64url");
const origin = choose("APP_ORIGIN", "http://localhost:3000");
const databasePassword = choose("POSTGRES_PASSWORD", random());
const localOrigin = new URL(origin);

if (!["localhost", "127.0.0.1", "[::1]"].includes(localOrigin.hostname))
    throw new Error(
        "This setup helper is for loopback development only; configure a shared deployment manually.",
    );

const values = {
    APP_ORIGIN: origin,
    AUTH_ENABLED: "true",
    AUTH_SECRET: choose("AUTH_SECRET", random()),
    KEYCLOAK_ISSUER: choose(
        "KEYCLOAK_ISSUER",
        "http://localhost:8080/realms/aviate-supply",
    ),
    KEYCLOAK_CLIENT_ID: choose("KEYCLOAK_CLIENT_ID", "aviate-supply-web"),
    KEYCLOAK_CLIENT_SECRET: choose("KEYCLOAK_CLIENT_SECRET", random()),
    KEYCLOAK_ALLOW_HTTP: choose("KEYCLOAK_ALLOW_HTTP", "true"),
};

if (
    !["http:", "https:"].includes(localOrigin.protocol) ||
    localOrigin.pathname !== "/" ||
    localOrigin.search ||
    localOrigin.hash ||
    localOrigin.username ||
    localOrigin.password
)
    throw new Error(
        "APP_ORIGIN must be a loopback origin without a path, credentials or query.",
    );
if (
    values.KEYCLOAK_ISSUER !== "http://localhost:8080/realms/aviate-supply" ||
    values.KEYCLOAK_CLIENT_ID !== "aviate-supply-web"
)
    throw new Error(
        "Existing identity settings use a different issuer or client. Configure that deployment manually; this helper prepares the bundled local realm only.",
    );
if (values.KEYCLOAK_ALLOW_HTTP !== "true" || values.AUTH_SECRET.length < 32)
    throw new Error(
        "The bundled local realm requires the explicit loopback HTTP exception and a strong application encryption secret.",
    );

for (const name of Object.keys(values).filter(
    (name) => name !== "AUTH_ENABLED",
)) {
    if (
        valid(local[name]) &&
        valid(docker[name]) &&
        local[name] !== docker[name]
    ) {
        throw new Error(
            `${name} differs between .env and .env.local; reconcile it before running setup. Existing values were not changed.`,
        );
    }
}

function merge(text, additions) {
    for (const [key, value] of Object.entries(additions)) {
        const present = parseEnv(text)[key];

        if (valid(present) && key !== "AUTH_ENABLED") continue;
        const line = `${key}=${JSON.stringify(value)}`;
        const pattern = new RegExp(`^${key}=.*$`, "m");
        text = pattern.test(text)
            ? text.replace(pattern, line)
            : text.trimEnd() + "\n" + line + "\n";
    }

    return text.trimStart().trimEnd() + "\n";
}

const dockerAdditions = {
    ...values,
    POSTGRES_PASSWORD: databasePassword,
    KEYCLOAK_POSTGRES_PASSWORD: choose("KEYCLOAK_POSTGRES_PASSWORD", random()),
    KEYCLOAK_ADMIN_USERNAME: choose("KEYCLOAK_ADMIN_USERNAME", "aviate-admin"),
    KEYCLOAK_ADMIN_PASSWORD: choose("KEYCLOAK_ADMIN_PASSWORD", random()),
};

const localAdditions = {
    ...values,
    DATABASE_URL: choose(
        "DATABASE_URL",
        `postgresql://supply:${encodeURIComponent(databasePassword)}@localhost:5433/aviate_supply`,
    ),
    REDIS_URL: choose("REDIS_URL", "redis://localhost:6380"),
    CATALOG_MODE: choose("CATALOG_MODE", "demo"),
};

if (process.argv.includes("--check")) {
    const missing = Object.keys(dockerAdditions).filter(
        (key) => !valid(docker[key]),
    );
    const missingLocal = Object.keys(localAdditions).filter(
        (key) => !valid(local[key]),
    );
    console.log(
        missing.length || missingLocal.length
            ? "Local identity configuration is not prepared. Run npm run auth:setup when ready to configure local Keycloak."
            : "Local identity configuration is present. Service startup and login still require verification.",
    );
} else {
    await writeFile(new URL(".env", root), merge(dockerText, dockerAdditions), {
        mode: 0o600,
    });
    await writeFile(
        new URL(".env.local", root),
        merge(localText, localAdditions),
        { mode: 0o600 },
    );

    console.log(
        "Prepared ignored .env and .env.local files with local identity configuration. Existing non-placeholder values were preserved.",
    );
    console.log(
        "Bootstrap administrator credentials are in .env. Secrets were not printed. Restart a running Next.js server after preparing the services.",
    );
}
