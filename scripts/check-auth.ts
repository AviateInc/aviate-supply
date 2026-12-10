import { loadEnvFile } from "node:process";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { Pool } from "pg";
import { authSettings } from "../lib/auth/settings";
import { discoverIdentity } from "../lib/auth/oidc";

async function main() {
    try {
        loadEnvFile(fileURLToPath(new URL("../.env.local", import.meta.url)));
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    let failures = 0;
    const candidates = [
        "docker",
        "C:/Program Files/Docker/Docker/resources/bin/docker.exe",
        (process.env.LOCALAPPDATA || "") +
            "/Programs/DockerDesktop/resources/bin/docker.exe",
    ];
    let dockerReady = false;
    for (const executable of candidates) {
        if (executable !== "docker" && !existsSync(executable)) continue;
        const result = spawnSync(
            executable,
            ["info", "--format", "{{.ServerVersion}}"],
            { encoding: "utf8", windowsHide: true, timeout: 10000 },
        );
        if (
            result.error &&
            (result.error as NodeJS.ErrnoException).code === "ENOENT"
        )
            continue;
        dockerReady = result.status === 0;
        break;
    }
    console.log(
        dockerReady
            ? "PASS Docker engine is available"
            : "NOT READY Docker engine: install/start Docker Desktop for the bundled local stack",
    );
    if (!dockerReady) failures++;
    let settings;
    try {
        settings = authSettings();
    } catch {
        /* Never print configuration or secrets. */
    }
    if (!settings) {
        console.log(
            "NOT READY Identity configuration: run npm run auth:setup for the bundled local realm",
        );
        process.exitCode = 1;
        return;
    }
    console.log("PASS Identity configuration is enabled and valid");
    try {
        await discoverIdentity(settings);
        console.log("PASS Keycloak discovery and endpoint boundaries");
    } catch {
        console.log(
            "NOT READY Keycloak: start the identity services and verify the configured realm",
        );
        failures++;
    }
    if (!process.env.DATABASE_URL) {
        console.log("NOT READY Commerce database configuration");
        failures++;
    } else {
        const pool = new Pool({
            connectionString: process.env.DATABASE_URL,
            connectionTimeoutMillis: 3000,
            statement_timeout: 5000,
        });
        try {
            const result = await pool.query(
                "SELECT to_regclass('app_users') AS users,to_regclass('organization_memberships') AS memberships,to_regclass('auth_sessions') AS sessions,to_regclass('auth_logout_events') AS logout_events,to_regclass('organization_audit_events') AS organization_audit,to_regclass('organization_invitations') AS invitations,to_regclass('organization_invitation_events') AS invitation_events,to_regclass('account_carts') AS account_carts,to_regclass('account_cart_items') AS account_cart_items,to_regclass('account_cart_merges') AS account_cart_merges,to_regclass('account_addresses') AS account_addresses,to_regclass('account_address_events') AS account_address_events,EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='organization_invitations' AND column_name='delegated') AS delegated_invitations",
            );
            if (Object.values(result.rows[0]).some((value) => !value))
                throw new Error("Migrations missing");
            console.log("PASS Commerce database and identity migrations");
        } catch {
            console.log(
                "NOT READY Commerce database: verify connectivity and apply all migrations",
            );
            failures++;
        } finally {
            await pool.end();
        }
    }
    console.log(
        failures
            ? "Identity readiness checks need attention; no secrets were printed."
            : "Identity services are ready for sign-in testing; browser and partner acceptance remain separate.",
    );
    if (failures) process.exitCode = 1;
}
main().catch(() => {
    console.error(
        "Identity readiness check could not finish. Verify local configuration.",
    );
    process.exitCode = 1;
});
