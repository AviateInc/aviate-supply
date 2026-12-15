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
import {
    demoCatalogPage,
    demoProductBySku,
    demoProductsById,
} from "./demo-catalog";
import {
    authorizedPricing,
    type OrganizationPricing,
} from "./organization-pricing";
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
const productFields =
    "id,sku,name,brand,supplier,category,unit,art,color,description";
const productColumns = `${productFields},price_cents`;
const pricingJoin = (source: "products" | "catalog_page") =>
    `LEFT JOIN organization_product_prices op ON op.product_id=${source}.id
     AND op.organization_id=(SELECT organization_id FROM authorized)`;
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
    pricing: OrganizationPricing | null = null,
): Promise<LivePage> {
    const sortColumn =
        filters.sort === "low" || filters.sort === "high"
            ? "price_cents"
            : "name";
    const cursor = position.after ?? position.before;
    const priceSort = sortColumn === "price_cents";
    const boundary =
        cursor &&
        (
            await database.query<{ id: string; value: number | string }>(
                pricing && priceSort
                    ? `WITH authorized AS (${authorizedPricing("$2", "$3")})
                       SELECT id,COALESCE(op.unit_price_cents,price_cents) AS value
                       FROM products ${pricingJoin("products")} WHERE id=$1 AND active=true`
                    : `SELECT id,${sortColumn} AS value FROM products WHERE id=$1 AND active=true`,
                pricing && priceSort
                    ? [cursor, pricing.organizationId, pricing.userId]
                    : [cursor],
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
    const overrideWhere = [...where];
    if (boundary) {
        const boundaryValue = bind(boundary.value);
        const boundaryId = bind(boundary.id);
        const comparison = descending ? "<" : ">";
        where.push(
            `(${sortColumn},id) ${comparison} (${boundaryValue},${boundaryId})`,
        );
        overrideWhere.push(
            `(op.unit_price_cents,id) ${comparison} (${boundaryValue},${boundaryId})`,
        );
        if (filters.q && priceSort)
            where.push(
                `price_cents ${descending ? "<=" : ">="} ${boundaryValue}`,
            );
    }

    const authorized =
        pricing &&
        authorizedPricing(bind(pricing.organizationId), bind(pricing.userId));
    if (authorized && priceSort)
        where.push(`NOT EXISTS (SELECT 1 FROM organization_product_prices op
                    WHERE op.product_id=products.id AND op.organization_id=(SELECT organization_id FROM authorized))`);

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
        if (priceSort) {
            // Prices are nonnegative integers. Distance from the relevant end
            // of the range gives the requested price order on the GiST index.
            const anchor = descending ? 2_147_483_647 : 0;
            matches = `(${textCandidates} ORDER BY price_cents <-> ${anchor},id ${direction} LIMIT ${limit})
                       UNION ALL
                       (${skuCandidates} ORDER BY ${searchSort} ${direction},id ${direction} LIMIT ${limit})`;
        }
        overrideWhere.push(`(${textMatch} OR lower(sku) LIKE ${sku})`);
        sql = `WITH page AS (
                   SELECT id FROM (${matches}) AS matches
                   ORDER BY ${searchSort} ${direction},id ${direction} LIMIT ${limit}
               )
               SELECT ${productColumns} FROM products JOIN page USING (id) ORDER BY ${order}`;
    }
    if (authorized) {
        if (priceSort) {
            // Keep the public price index path and merge only the best page from each set.
            sql = `WITH authorized AS (${authorized}), public_page AS (${sql}),
                   override_page AS (
                       SELECT ${productFields},op.unit_price_cents AS price_cents
                       FROM organization_product_prices op JOIN products ON products.id=op.product_id
                       WHERE op.organization_id=(SELECT organization_id FROM authorized) AND ${overrideWhere.join(" AND ")}
                       ORDER BY op.unit_price_cents ${direction},id ${direction} LIMIT ${limit}
                   )
                   SELECT * FROM (SELECT * FROM public_page UNION ALL SELECT * FROM override_page) AS combined
                   ORDER BY ${order} LIMIT ${limit}`;
        } else {
            sql = `WITH authorized AS (${authorized}), catalog_page AS (${sql})
                   SELECT ${productFields},COALESCE(op.unit_price_cents,price_cents) AS price_cents
                   FROM catalog_page ${pricingJoin("catalog_page")} ORDER BY ${order}`;
        }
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
    pricing: OrganizationPricing | null = null,
): Promise<CatalogPage> {
    if (process.env.CATALOG_MODE !== "live")
        return {
            mode: "demo",
            ...demoCatalogPage(filters, position.page ?? 1),
        };

    // Cache only the first unfiltered public page, never account prices or arbitrary searches.
    const cacheable =
        !pricing &&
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
    const page = await queryLivePage(filters, position, db(), pricing);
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

export async function cartProducts(
    ids: string[],
    pricing: OrganizationPricing | null = null,
): Promise<Product[]> {
    if (!ids.length) return [];
    if (process.env.CATALOG_MODE !== "live") return demoProductsById(ids);

    const result = await db().query<ProductRow>(
        pricing
            ? `WITH authorized AS (${authorizedPricing("$2", "$3")})
               SELECT ${productFields},COALESCE(op.unit_price_cents,price_cents) AS price_cents
               FROM products ${pricingJoin("products")} WHERE active=true AND id=ANY($1::text[])`
            : `SELECT ${productColumns} FROM products WHERE active=true AND id=ANY($1::text[])`,
        pricing ? [ids, pricing.organizationId, pricing.userId] : [ids],
    );
    return result.rows.map(toProduct);
}

export async function reorderProducts(
    items: { supplier: string; sku: string }[],
    pricing: OrganizationPricing | null,
): Promise<Product[]> {
    if (!items.length) return [];
    if (process.env.CATALOG_MODE !== "live") {
        return items.flatMap(({ supplier, sku }) => {
            const product = demoProductBySku(supplier, sku);
            return product ? [product] : [];
        });
    }
    const { rows } = await db().query<{ id: string }>(
        `SELECT p.id FROM products p JOIN jsonb_to_recordset($1::jsonb) AS i(supplier text,sku text)
         ON (p.supplier,p.sku)=(i.supplier,i.sku) WHERE p.active`,
        [JSON.stringify(items)],
    );
    return cartProducts(
        rows.map(({ id }) => id),
        pricing,
    );
}
