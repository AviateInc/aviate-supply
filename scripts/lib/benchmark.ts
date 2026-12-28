import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { access, readFile, readdir } from "node:fs/promises";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";

const host = "127.0.0.1";
const standalone = new URL("../../.next/standalone/", import.meta.url);
const maxDatabaseCpus = 6;
export const databaseMemoryMiB = 1152;
type DatabaseCheck = (
    database: Pool,
    databaseUrl: string,
    cpuLimit: number,
) => Promise<void>;

export async function waitFor(check: () => Promise<boolean>, label: string) {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
        if (await check().catch(() => false)) return;
        await delay(250);
    }
    throw new Error(`Timed out waiting for ${label}`);
}

export async function withBenchmarkDatabase(
    workload: "catalog" | "punchout" | "dashboard" | "pricing" | "checkout",
    run: DatabaseCheck,
) {
    await access(new URL("server.js", standalone)).catch(() => {
        throw new Error(
            "Run npm run build before benchmarking the storefront.",
        );
    });
    return withDisposablePostgres(`${workload}-benchmark`, run);
}

export async function withDisposablePostgres(
    label: string,
    run: DatabaseCheck,
) {
    const name = `aviate-${label}-${randomBytes(5).toString("hex")}`;
    const password = randomBytes(24).toString("base64url");
    const docker = (...args: string[]) =>
        execFileSync("docker", args, {
            encoding: "utf8",
            timeout: 60_000,
            windowsHide: true,
            env: { ...process.env, POSTGRES_PASSWORD: password },
        }).trim();
    const hostCpus = Number(docker("info", "--format", "{{.NCPU}}"));
    assert.ok(
        Number.isSafeInteger(hostCpus) && hostCpus > 0,
        "Docker must report a positive CPU count",
    );
    const cpuLimit = Math.min(maxDatabaseCpus, hostCpus);
    docker(
        "run",
        "--detach",
        "--rm",
        "--name",
        name,
        "--memory",
        `${databaseMemoryMiB}m`,
        "--cpus",
        String(cpuLimit),
        "-p",
        `${host}::5432`,
        "-e",
        "POSTGRES_PASSWORD",
        "-e",
        "POSTGRES_DB=benchmark",
        "postgres:17-alpine",
        "-c",
        "shared_buffers=128MB",
        "-c",
        "maintenance_work_mem=96MB",
        "-c",
        "max_parallel_maintenance_workers=0",
        "-c",
        "max_parallel_workers_per_gather=0",
    );

    try {
        const address = docker("port", name, "5432/tcp");
        assert.match(address, /^127\.0\.0\.1:\d+$/);
        const databaseUrl = `postgresql://postgres:${password}@${address}/benchmark`;
        const database = new Pool({
            connectionString: databaseUrl,
            max: 1,
            connectionTimeoutMillis: 1500,
        });
        try {
            await waitFor(
                async () => (await database.query("SELECT 1")).rowCount === 1,
                "benchmark PostgreSQL",
            );
            await run(database, databaseUrl, cpuLimit);
        } finally {
            await database.end();
        }
    } finally {
        docker("stop", "-t", "1", name);
    }
}

export async function withBenchmarkRedis(
    workload: "dashboard" | "pricing",
    run: (url: string, pause: (paused: boolean) => void) => Promise<void>,
) {
    const name = `aviate-${workload}-redis-${randomBytes(5).toString("hex")}`;
    const docker = (...args: string[]) =>
        execFileSync("docker", args, {
            encoding: "utf8",
            timeout: 60_000,
            windowsHide: true,
        }).trim();
    docker(
        "run",
        "--detach",
        "--rm",
        "--name",
        name,
        "--memory",
        "128m",
        "-p",
        `${host}::6379`,
        "redis:7.4-alpine",
        "redis-server",
        "--save",
        "",
        "--appendonly",
        "no",
    );
    let paused = false;
    try {
        const address = docker("port", name, "6379/tcp");
        assert.match(address, /^127\.0\.0\.1:\d+$/);
        await waitFor(
            async () => docker("exec", name, "redis-cli", "ping") === "PONG",
            "benchmark Redis",
        );
        await run(`redis://${address}`, (value) => {
            if (value === paused) return;
            docker(value ? "pause" : "unpause", name);
            paused = value;
        });
    } finally {
        if (paused) docker("unpause", name);
        docker("stop", "-t", "1", name);
    }
}

export async function migrateBenchmarkDatabase(database: Pool) {
    const migrations = new URL("../../db/", import.meta.url);
    for (const migration of (await readdir(migrations))
        .filter((file) => file.endsWith(".sql"))
        .sort()) {
        await database.query(
            await readFile(new URL(migration, migrations), "utf8"),
        );
    }
}

export async function withBenchmarkApp(
    databaseUrl: string,
    config: { CATALOG_MODE: "demo" | "live" } & Partial<NodeJS.ProcessEnv>,
    run: (origin: string) => Promise<void>,
) {
    const reservation = createServer();
    reservation.listen(0, host);
    await once(reservation, "listening");
    const bound = reservation.address();
    assert.ok(bound && typeof bound !== "string");
    const { port } = bound;
    await new Promise<void>((resolve) => reservation.close(() => resolve()));
    const origin = `http://${host}:${port}`;
    const app = spawn(process.execPath, ["server.js"], {
        cwd: fileURLToPath(standalone),
        env: {
            ...process.env,
            APP_ORIGIN: origin,
            REDIS_URL: "",
            AUTH_ENABLED: "false",
            PUNCHOUT_SANDBOX_ENABLED: "false",
            SANDBOX_ORDERS_ENABLED: "false",
            ...config,
            PORT: String(port),
            HOSTNAME: host,
            DATABASE_URL: databaseUrl,
        },
        stdio: ["ignore", "ignore", "inherit"],
        windowsHide: true,
    });
    const closed = once(app, "close");
    try {
        await waitFor(async () => {
            const health = await fetch(origin + "/api/health", {
                signal: AbortSignal.timeout(1500),
            });
            if (!health.ok) return false;
            const status = await health.json();
            return (
                status.catalog === config.CATALOG_MODE &&
                status.database === "connected"
            );
        }, "benchmark storefront");
        await run(origin);
    } finally {
        if (app.exitCode === null) app.kill();
        await closed;
    }
}

export async function measure(
    requests: number,
    concurrency: number,
    request: (index: number) => Promise<unknown>,
) {
    const elapsed: number[] = [];
    const errors = new Map<string, number>();
    const started = performance.now();
    await Promise.all(
        Array.from({ length: concurrency }, async (_, lane) => {
            for (let index = lane; index < requests; index += concurrency) {
                const requestStarted = performance.now();
                try {
                    await request(index);
                    elapsed.push(performance.now() - requestStarted);
                } catch (error) {
                    const message =
                        error instanceof Error ? error.message : String(error);
                    errors.set(message, (errors.get(message) ?? 0) + 1);
                }
            }
        }),
    );
    const wall = performance.now() - started;
    elapsed.sort((a, b) => a - b);
    const percentile = (p: number) =>
        elapsed.length
            ? Math.round(elapsed[Math.ceil(p * elapsed.length) - 1])
            : null;
    return {
        requests,
        failures: requests - elapsed.length,
        p50Ms: percentile(0.5),
        p95Ms: percentile(0.95),
        maxMs: percentile(1),
        successfulRequestsPerSecond: Number(
            ((elapsed.length * 1000) / wall).toFixed(1),
        ),
        errors: Object.fromEntries(errors),
    };
}
