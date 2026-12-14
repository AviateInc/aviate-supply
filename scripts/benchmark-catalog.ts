import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { access, readFile } from "node:fs/promises";
import { createServer } from "node:net";
import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { catalogPageSize } from "../lib/catalog-query";
import { demoProducts } from "../lib/products";

const productCount = 2_000_000;
const concurrency = 8;
const requestsPerScenario = 40;
const databaseCpuLimit = 6;
const databaseMemoryMiB = 1152;
const root = new URL("../", import.meta.url);
const standalone = new URL(".next/standalone/", root);

async function waitFor(check: () => Promise<boolean>, label: string) {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
        if (await check().catch(() => false)) return;
        await delay(250);
    }
    throw new Error(`Timed out waiting for ${label}`);
}

async function seed(database: Pool) {
    const templates = demoProducts.map((product) => ({
        ...product,
        price_cents: Math.round(product.price * 100),
    }));
    const started = performance.now();
    await database.query(
        await readFile(new URL("db/001-foundation.sql", root), "utf8"),
    );
    await database.query(
        `WITH templates AS (
             SELECT row_number() OVER () - 1 AS template, t.*
             FROM jsonb_to_recordset($1::jsonb) AS t(name text, brand text, supplier text,
                 category text, unit text, description text, art text, color text, price_cents int)
         )
         INSERT INTO products (id, sku, name, brand, supplier, category, unit, uom,
             description, art, color, price_cents, active)
         SELECT 'bench-' || serial, 'BENCH-' || serial,
             t.name || CASE WHEN n % 1999 = 0 THEN ' Calibration fixture ' ELSE ' ' END || serial,
             t.brand, t.supplier, t.category, t.unit, 'EA', t.description, t.art, t.color,
             t.price_cents + n % 401, true
         FROM generate_series(1, $2::int) AS n
         JOIN templates t ON t.template = (n - 1) % $3::int
         CROSS JOIN LATERAL (SELECT lpad(n::text, 7, '0') AS serial) AS generated`,
        [JSON.stringify(templates), productCount, templates.length],
    );
    console.log(
        `Inserted ${productCount.toLocaleString("en-US")} synthetic products in ${Math.round(performance.now() - started)} ms`,
    );
    const indexing = performance.now();
    for (const migration of [
        "011-catalog-browsing.sql",
        "012-catalog-search-document.sql",
        "013-catalog-price-search.sql",
    ]) {
        await database.query(
            await readFile(new URL(`db/${migration}`, root), "utf8"),
        );
    }
    await database.query("ANALYZE products");
    const {
        rows: [size],
    } = await database.query<{ count: number; size: string }>(
        `SELECT count(*)::int AS count, pg_size_pretty(pg_total_relation_size('products')) AS size FROM products`,
    );
    assert.equal(size.count, productCount);
    console.log(
        `Indexed and analyzed in ${Math.round(performance.now() - indexing)} ms (${size.size} including product indexes)`,
    );
}

const scenarios = [
    { name: "First page", query: "", cards: catalogPageSize },
    {
        name: "Exact SKU",
        query: "?q=BENCH-1999999",
        cards: 1,
        sku: "BENCH-1999999",
    },
    {
        name: "Selective search",
        query: "?q=calibration+fixture",
        cards: catalogPageSize,
    },
    { name: "No results", query: "?q=zz-no-such-product", cards: 0 },
    {
        name: "Popular search sorted by price",
        query: "?q=work+gloves&supplier=Grainger&sort=low",
        cards: catalogPageSize,
        firstSku: "BENCH-0001604",
    },
    {
        name: "Popular search sorted by descending price",
        query: "?q=work+gloves&supplier=Grainger&sort=high",
        cards: catalogPageSize,
        firstSku: "BENCH-1997380",
    },
    {
        name: "Deep cursor page",
        query: "?after=bench-1920000",
        cards: catalogPageSize,
        sku: "BENCH-1920008",
    },
];

async function fetchPage(origin: string, scenario: (typeof scenarios)[number]) {
    const started = performance.now();
    const response = await fetch(origin + "/" + scenario.query, {
        signal: AbortSignal.timeout(15_000),
    });
    const html = await response.text();
    assert.equal(response.status, 200, `${scenario.name} HTTP status`);
    assert.equal(
        html.match(/class="product-card"/g)?.length ?? 0,
        scenario.cards,
    );
    if (scenario.sku)
        assert.ok(html.includes(`class="product-sku">${scenario.sku}</span>`));
    if (scenario.firstSku)
        assert.equal(
            html.match(/class="product-sku">([^<]+)/)?.[1],
            scenario.firstSku,
        );
    if (scenario.cards === 0) assert.ok(html.includes("No products found"));
    return performance.now() - started;
}

async function measure(origin: string, scenario: (typeof scenarios)[number]) {
    const elapsed: number[] = [];
    const errors = new Map<string, number>();
    const started = performance.now();
    await Promise.all(
        Array.from({ length: concurrency }, async (_, lane) => {
            for (
                let request = lane;
                request < requestsPerScenario;
                request += concurrency
            ) {
                try {
                    elapsed.push(await fetchPage(origin, scenario));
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
        scenario: scenario.name,
        requests: requestsPerScenario,
        failures: requestsPerScenario - elapsed.length,
        p50Ms: percentile(0.5),
        p95Ms: percentile(0.95),
        maxMs: percentile(1),
        successfulRequestsPerSecond: Number(
            ((elapsed.length * 1000) / wall).toFixed(1),
        ),
        errors: Object.fromEntries(errors),
    };
}

async function main() {
    await access(new URL("server.js", standalone)).catch(() => {
        throw new Error(
            "Run npm run build before benchmarking the standalone storefront.",
        );
    });
    const name = "aviate-catalog-benchmark-" + randomBytes(5).toString("hex");
    const password = randomBytes(24).toString("base64url");
    const docker = (...args: string[]) =>
        execFileSync("docker", args, {
            encoding: "utf8",
            timeout: 60_000,
            windowsHide: true,
            env: { ...process.env, POSTGRES_PASSWORD: password },
        }).trim();
    docker(
        "run",
        "--detach",
        "--rm",
        "--name",
        name,
        "--memory",
        `${databaseMemoryMiB}m`,
        "--cpus",
        String(databaseCpuLimit),
        "-p",
        "127.0.0.1::5432",
        "-e",
        "POSTGRES_PASSWORD",
        "-e",
        "POSTGRES_DB=catalog_benchmark",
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
        const databaseUrl = `postgresql://postgres:${password}@${address}/catalog_benchmark`;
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
            await seed(database);
        } finally {
            await database.end();
        }

        const reservation = createServer();
        reservation.listen(0, "127.0.0.1");
        await once(reservation, "listening");
        const bound = reservation.address();
        assert.ok(bound && typeof bound !== "string");
        const { port } = bound;
        await new Promise<void>((resolve) =>
            reservation.close(() => resolve()),
        );
        const origin = `http://127.0.0.1:${port}`;
        const app = spawn(process.execPath, ["server.js"], {
            cwd: fileURLToPath(standalone),
            env: {
                ...process.env,
                APP_ORIGIN: origin,
                PORT: String(port),
                HOSTNAME: "127.0.0.1",
                DATABASE_URL: databaseUrl,
                REDIS_URL: "",
                AUTH_ENABLED: "false",
                CATALOG_MODE: "live",
                PUNCHOUT_SANDBOX_ENABLED: "false",
                SANDBOX_ORDERS_ENABLED: "false",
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
                    status.catalog === "live" && status.database === "connected"
                );
            }, "live benchmark storefront");
            console.log(
                `${concurrency} concurrent requests, ${requestsPerScenario} requests per scenario, PostgreSQL limited to ${databaseCpuLimit} CPUs and ${databaseMemoryMiB} MiB, Redis disabled`,
            );
            const results = [];
            for (const scenario of scenarios) {
                try {
                    await fetchPage(origin, scenario);
                } catch (error) {
                    console.error(`${scenario.name} warm-up failed`, error);
                }
                results.push(await measure(origin, scenario));
                console.log(JSON.stringify(results.at(-1)));
            }
            if (results.some((result) => result.failures > 0))
                process.exitCode = 1;
        } finally {
            if (app.exitCode === null) app.kill();
            await closed;
        }
    } finally {
        docker("stop", "-t", "1", name);
    }
}

main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
});
