import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import type { Pool } from "pg";
import { catalogPageSize } from "../lib/catalog-query";
import { demoProducts } from "../lib/products";

import {
    databaseMemoryMiB,
    measure,
    withBenchmarkApp,
    withBenchmarkDatabase,
} from "./lib/benchmark";

const productCount = 2_000_000;
const concurrency = 8;
const requestsPerScenario = 40;
const root = new URL("../", import.meta.url);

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
        "018-shopping-catalog.sql",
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
}

async function main() {
    await withBenchmarkDatabase(
        "catalog",
        async (database, databaseUrl, cpuLimit) => {
            await seed(database);
            await withBenchmarkApp(
                databaseUrl,
                { CATALOG_MODE: "live" },
                async (origin) => {
                    console.log(
                        `${concurrency} concurrent requests, ${requestsPerScenario} requests per scenario, PostgreSQL limited to ${cpuLimit} CPUs and ${databaseMemoryMiB} MiB, Redis disabled`,
                    );
                    for (const scenario of scenarios) {
                        try {
                            await fetchPage(origin, scenario);
                        } catch (error) {
                            console.error(
                                `${scenario.name} warm-up failed`,
                                error,
                            );
                        }
                        const result = await measure(
                            requestsPerScenario,
                            concurrency,
                            () => fetchPage(origin, scenario),
                        );
                        console.log(
                            JSON.stringify({
                                scenario: scenario.name,
                                ...result,
                            }),
                        );
                        if (result.failures) process.exitCode = 1;
                    }
                },
            );
        },
    );
}

main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
});
