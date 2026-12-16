import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { createTestPostgres } from "./support/postgres";
import { queryLivePage } from "../lib/catalog";
import { readCatalogQuery, catalogPageSize } from "../lib/catalog-query";
import {
    demoCatalogPage,
    demoProductBySku,
    demoProductsById,
} from "../lib/demo-catalog";
import { demoProducts } from "../lib/products";
import { priceCart } from "../lib/cart";
import type { AuthDatabase } from "../lib/auth/session";

const defaultFilters = readCatalogQuery({}).filters;

test("two million demo listings are paged, unique, and purchasable by stable ID", () => {
    const first = demoCatalogPage(defaultFilters, 1);
    assert.equal(first.total, 2_000_000);
    assert.equal(first.products.length, catalogPageSize);
    assert.deepEqual(
        first.products.slice(0, demoProducts.length),
        demoProducts,
    );
    const second = demoCatalogPage(defaultFilters, 2);
    assert.equal(
        new Set(
            [...first.products, ...second.products].map(
                (product) => product.id,
            ),
        ).size,
        2 * catalogPageSize,
    );
    const last = demoCatalogPage(defaultFilters, Number.MAX_SAFE_INTEGER);
    assert.equal(last.page, 83_334);
    assert.equal(last.products.length, 8);
    const product = last.products[0];
    assert.deepEqual(demoProductsById([product.id]), [product]);
    assert.deepEqual(demoProductBySku(product.supplier, product.sku), product);
    assert.equal(
        demoProductBySku(
            product.supplier === "Grainger" ? "Staples" : "Grainger",
            product.sku,
        ),
        undefined,
    );
    assert.deepEqual(
        demoProductsById([
            "sample-safety-glasses-250000",
            "sample-missing-000001",
        ]),
        [],
    );
    assert.equal(
        priceCart(
            [{ id: product.id, quantity: 2 }],
            demoProductsById([product.id]),
        ).subtotalCents,
        2490,
    );
});

test("demo filtering and sorting cover the full collection and exact generated SKUs", () => {
    const search = demoCatalogPage(
        { ...defaultFilters, q: "DEMO-GR-001-V249999" },
        1,
    );
    assert.equal(search.total, 1);
    assert.equal(search.products[0].sku, "DEMO-GR-001-V249999");
    const byName = demoCatalogPage(
        { ...defaultFilters, q: search.products[0].name },
        1,
    );
    assert.deepEqual(byName.products, search.products);
    const prefix = demoCatalogPage(
        { ...defaultFilters, q: "DEMO-GR-001-V24999" },
        1,
    );
    assert.equal(prefix.total, 10);
    const office = demoCatalogPage(
        {
            ...defaultFilters,
            category: "Office supplies",
            supplier: "Staples",
            sort: "high",
        },
        1,
    );
    assert.equal(office.total, 500_000);
    assert.ok(office.products.every((product) => product.price === 48.99));
    assert.equal(
        demoCatalogPage({ ...defaultFilters, q: "zz-no-such-product" }, 7)
            .total,
        0,
    );
});

test("live keyset pages pass the former 200 row cap and preserve filter and sort boundaries", async () => {
    const pg = createTestPostgres();
    const database = { query: pg.query.bind(pg) } as Pick<
        AuthDatabase,
        "query"
    >;
    try {
        for (const migration of [
            "001-foundation.sql",
            "011-catalog-browsing.sql",
            "012-catalog-search-document.sql",
            "013-catalog-price-search.sql",
            "018-shopping-catalog.sql",
        ]) {
            await pg.exec(
                await readFile(
                    new URL(`../db/${migration}`, import.meta.url),
                    "utf8",
                ),
            );
        }
        await pg.exec(`INSERT INTO products(id,supplier,sku,name,category,unit,uom,price_cents,active)
            SELECT 'fixture-' || lpad(n::text,3,'0'), 'Staples', 'FIXTURE-' || lpad(n::text,3,'0'),
                   'Work gloves ' || lpad(n::text,3,'0'), 'Safety & PPE', 'pair', 'PR', n / 2, true
            FROM generate_series(1, 260) n;
            UPDATE products SET active=false WHERE id='fixture-260';`);
        const filters = {
            ...defaultFilters,
            q: "work gloves",
            category: "Safety & PPE",
            supplier: "Staples",
            sort: "high",
        } as const;
        const first = await queryLivePage(filters, {}, database);
        assert.equal(first.products[0].id, "fixture-259");
        assert.equal(first.previous, undefined);
        let current = first;
        const seen: string[] = [];
        for (;;) {
            seen.push(...current.products.map((product) => product.id));
            if (!current.next) break;
            current = await queryLivePage(filters, current.next, database);
        }
        assert.equal(new Set(seen).size, 259);
        assert.equal(seen.length, 259);
        assert.equal(seen.at(-1), "fixture-001");
        assert.ok(current.previous);
        const previous = await queryLivePage(
            filters,
            current.previous!,
            database,
        );
        assert.deepEqual(
            previous.products.map((product) => product.id),
            seen.slice(-43, -19),
        );
        const ascending = await queryLivePage(
            { ...filters, sort: "low" },
            {},
            database,
        );
        assert.deepEqual(
            ascending.products.map((product) => product.id),
            seen.slice(-catalogPageSize).reverse(),
        );
        await pg.exec(`UPDATE products SET name='Fixture-25 gloves'
            WHERE id IN ('fixture-001','fixture-250')`);
        const sku = await queryLivePage(
            { ...defaultFilters, q: "fixture-25", sort: "low" },
            {},
            database,
        );
        assert.deepEqual(
            sku.products.map((product) => product.id),
            ["fixture-001", ...seen.slice(0, 10).reverse()],
        );
    } finally {
        await pg.close();
    }
});
