import { createClient } from "redis";
import { db } from "./db";
import type { AuthDatabase } from "./auth/session";
import {
    allCategories,
    allSuppliers,
    catalogPageSize,
    type CatalogFilters,
    type CatalogPosition,
} from "./catalog-query";
import { demoCatalogPage, demoProductsById } from "./demo-catalog";
import type { Product } from "./products";

let redis: ReturnType<typeof createClient> | undefined;
let connecting: Promise<void> | undefined;

async function cache() {
    if (!process.env.REDIS_URL) return null;
    redis ??= createClient({
        url: process.env.REDIS_URL,
        socket: { connectTimeout: 1000, reconnectStrategy: false },
    }).on("error", () => {});

    if (!redis.isOpen) {
        connecting ??= redis
            .connect()
            .then(() => {})
            .finally(() => {
                connecting = undefined;
            });
        await connecting;
    }

    return redis;
}

type ProductRow = Omit<Product, "price"> & { price_cents: number };
const productColumns =
    "id,sku,name,brand,supplier,category,price_cents,unit,art,color,description";
const toProduct = ({ price_cents, ...row }: ProductRow): Product => ({
    ...row,
    price: price_cents / 100,
});

type LivePage = {
    products: Product[];
    next?: CatalogPosition;
    previous?: CatalogPosition;
};
export type CatalogPage =
    | ({ mode: "demo" } & ReturnType<typeof demoCatalogPage>)
    | ({ mode: "live" } & LivePage);

export async function queryLivePage(
    filters: CatalogFilters,
    position: CatalogPosition,
    database: Pick<AuthDatabase, "query"> = db(),
): Promise<LivePage> {
    const sortColumn =
        filters.sort === "low" || filters.sort === "high"
            ? "price_cents"
            : "name";
    const cursor = position.after ?? position.before;
    const boundary =
        cursor &&
        (
            await database.query<{ id: string; value: number | string }>(
                `SELECT id,${sortColumn} AS value FROM products WHERE id=$1 AND active=true`,
                [cursor],
            )
        ).rows[0];
    const reverse = Boolean(position.before && boundary);
    const descending = (filters.sort === "high") !== reverse;
    const direction = descending ? "DESC" : "ASC";
    const params: (string | number)[] = [];
    const bind = (value: string | number) => `$${params.push(value)}`;
    const where = ["active=true"];

    if (filters.category !== allCategories)
        where.push(`category=${bind(filters.category)}`);
    if (filters.supplier !== allSuppliers)
        where.push(`supplier=${bind(filters.supplier)}`);
    if (boundary) {
        const boundaryValue = bind(boundary.value);
        where.push(
            `(${sortColumn},id) ${descending ? "<" : ">"} (${boundaryValue},${bind(boundary.id)})`,
        );
        if (filters.q && sortColumn === "price_cents")
            where.push(
                `price_cents ${descending ? "<=" : ">="} ${boundaryValue}`,
            );
    }

    const order = `${sortColumn} ${direction},id ${direction}`;
    const limit = catalogPageSize + 1;
    const predicate = where.join(" AND ");
    let sql = `SELECT ${productColumns} FROM products WHERE ${predicate}
               ORDER BY ${order} LIMIT ${limit}`;
    if (filters.q) {
        const search = bind(filters.q);
        const sku = bind(
            filters.q.toLowerCase().replace(/[\\%_]/g, "\\$&") + "%",
        );
        const textMatch = `search_document @@ plainto_tsquery('simple',${search})`;
        const textCandidates = `SELECT id,${sortColumn} FROM products WHERE ${predicate} AND ${textMatch}`;
        const skuCandidates = `SELECT id,${sortColumn} FROM products WHERE ${predicate}
                               AND lower(sku) LIKE ${sku} AND (${textMatch}) IS NOT TRUE`;
        // Use a value-preserving expression so PostgreSQL sorts the matches
        // instead of walking the catalog's display-order index for rare terms.
        const searchSort =
            sortColumn === "name" ? "name || ''" : "price_cents + 0";
        let matches = `${textCandidates} UNION ALL ${skuCandidates}`;
        if (sortColumn === "price_cents") {
            // Prices are nonnegative integers. Distance from the relevant end
            // of the range gives the requested price order on the GiST index.
            const anchor = descending ? 2_147_483_647 : 0;
            matches = `(${textCandidates} ORDER BY price_cents <-> ${anchor},id ${direction} LIMIT ${limit})
                       UNION ALL
                       (${skuCandidates} ORDER BY ${searchSort} ${direction},id ${direction} LIMIT ${limit})`;
        }
        sql = `WITH page AS (
                   SELECT id FROM (${matches}) AS matches
                   ORDER BY ${searchSort} ${direction},id ${direction} LIMIT ${limit}
               )
               SELECT ${productColumns} FROM products JOIN page USING (id) ORDER BY ${order}`;
    }
    const { rows } = await database.query<ProductRow>(sql, params);
    const page = rows.slice(0, catalogPageSize);
    if (reverse) page.reverse();
    const first = page[0];
    const last = page.at(-1);
    const hasMore = rows.length > catalogPageSize;
    return {
        products: page.map(toProduct),
        previous:
            first && (reverse ? hasMore : boundary)
                ? { before: first.id }
                : undefined,
        next: last && (reverse || hasMore) ? { after: last.id } : undefined,
    };
}

export async function getCatalogPage(
    filters: CatalogFilters,
    position: CatalogPosition,
): Promise<CatalogPage> {
    if (process.env.CATALOG_MODE !== "live")
        return {
            mode: "demo",
            ...demoCatalogPage(filters, position.page ?? 1),
        };

    // Cache only the first unfiltered public page, never account prices or arbitrary searches.
    const cacheable =
        !filters.q &&
        filters.category === allCategories &&
        filters.supplier === allSuppliers &&
        filters.sort === "featured" &&
        !position.after &&
        !position.before;
    const key = "catalog:public:usd:v2:first";
    if (cacheable) {
        try {
            const client = await cache();
            const hit = await client?.get(key);
            if (hit) return { mode: "live", ...(JSON.parse(hit) as LivePage) };
        } catch {
            /* PostgreSQL remains authoritative. */
        }
    }
    const page = await queryLivePage(filters, position);
    if (cacheable) {
        try {
            const client = await cache();
            await client?.set(key, JSON.stringify(page), { EX: 60 });
        } catch {
            /* A cache outage must not fail the catalog. */
        }
    }
    return { mode: "live", ...page };
}

export async function cartProducts(ids: string[]): Promise<Product[]> {
    if (!ids.length) return [];
    if (process.env.CATALOG_MODE !== "live") return demoProductsById(ids);

    const result = await db().query<ProductRow>(
        `SELECT ${productColumns} FROM products WHERE active=true AND id=ANY($1::text[])`,
        [ids],
    );
    return result.rows.map(toProduct);
}
