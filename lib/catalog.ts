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
import { canPurchase, demoProducts, type Product } from "./products";
import { shoppingDetails, substitutionIds } from "./product-details";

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

type ProductRow = Pick<
    Product,
    | "id"
    | "sku"
    | "name"
    | "brand"
    | "supplier"
    | "category"
    | "unit"
    | "art"
    | "color"
    | "description"
> & {
    price_cents: number;
    price_updated_at: Date | string | null;
    subcategory: string;
    part_number: string | null;
    availability: Product["availability"] | null;
    pack_size: number | null;
    minimum_order: number;
    order_multiple: number;
    shopping_details: unknown;
};
const productFields =
    "id,sku,name,brand,supplier,category,unit,art,color,description,subcategory,part_number,availability,pack_size,minimum_order,order_multiple,shopping_details";
const productColumns = `${productFields},price_cents,price_updated_at`;
const scopedColumns = (source: "products" | "catalog_page") =>
    `${productFields},COALESCE(op.unit_price_cents,price_cents) AS price_cents,
    CASE WHEN op.product_id IS NULL THEN ${source}.price_updated_at ELSE op.price_updated_at END AS price_updated_at`;
const pricingJoin = (source: "products" | "catalog_page") =>
    `LEFT JOIN organization_product_prices op ON op.product_id=${source}.id
     AND op.organization_id=(SELECT organization_id FROM authorized)`;
const toProduct = ({
    price_cents,
    price_updated_at,
    subcategory,
    part_number,
    availability,
    pack_size,
    minimum_order,
    order_multiple,
    shopping_details,
    ...row
}: ProductRow): Product => ({
    ...row,
    price: price_cents / 100,
    subcategory: subcategory || undefined,
    partNumber: part_number ?? undefined,
    availability: availability ?? undefined,
    packSize: pack_size ?? undefined,
    minimumOrder: minimum_order,
    orderMultiple: order_multiple,
    priceUpdatedAt: price_updated_at
        ? new Date(price_updated_at).toISOString()
        : undefined,
    details: shoppingDetails.parse(shopping_details),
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
                       FROM products ${pricingJoin("products")} WHERE id=$1 AND active=true
                       AND (NOT contract_only OR op.product_id IS NOT NULL)`
                    : `SELECT id,${sortColumn} AS value FROM products WHERE id=$1 AND active=true
                       ${pricing ? "" : "AND NOT contract_only"}`,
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
    if (filters.subcategory)
        where.push(`subcategory=${bind(filters.subcategory)}`);
    if (filters.brand) where.push(`brand=${bind(filters.brand)}`);
    if (filters.availability)
        where.push(`availability=${bind(filters.availability)}`);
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
    where.push(
        authorized && !priceSort
            ? `(NOT contract_only OR EXISTS (SELECT 1 FROM organization_product_prices eligibility
                 WHERE eligibility.product_id=products.id AND eligibility.organization_id=(SELECT organization_id FROM authorized)))`
            : "NOT contract_only",
    );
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
        const identifierMatch = `(lower(sku) LIKE ${sku} OR lower(part_number) LIKE ${sku})`;
        const textCandidates = `SELECT id,${sortColumn} FROM products WHERE ${predicate} AND ${textMatch}`;
        const skuCandidates = `SELECT id,${sortColumn} FROM products WHERE ${predicate}
                               AND ${identifierMatch} AND (${textMatch}) IS NOT TRUE`;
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
        overrideWhere.push(`(${textMatch} OR ${identifierMatch})`);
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
                       SELECT ${productFields},op.unit_price_cents AS price_cents,op.price_updated_at
                       FROM organization_product_prices op JOIN products ON products.id=op.product_id
                       WHERE op.organization_id=(SELECT organization_id FROM authorized) AND ${overrideWhere.join(" AND ")}
                       ORDER BY op.unit_price_cents ${direction},id ${direction} LIMIT ${limit}
                   )
                   SELECT * FROM (SELECT * FROM public_page UNION ALL SELECT * FROM override_page) AS combined
                   ORDER BY ${order} LIMIT ${limit}`;
        } else {
            sql = `WITH authorized AS (${authorized}), catalog_page AS (${sql})
                   SELECT ${scopedColumns("catalog_page")}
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
        !filters.subcategory &&
        !filters.brand &&
        !filters.availability &&
        filters.sort === "featured" &&
        !position.after &&
        !position.before;
    const key = "catalog:public:usd:v3:first";
    if (cacheable) {
        try {
            const client = await cache();
            const hit = await client?.get(key);
            if (hit) {
                const cached = JSON.parse(hit) as LivePage;
                const ids = cached.products.map(({ id }) => id);
                const current = await cartProducts(ids);
                if (current.length === ids.length)
                    return {
                        ...cached,
                        mode: "live",
                        products: ids.map((id) =>
                            current.find((p) => p.id === id)!,
                        ),
                    };
            }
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
    database?: Pick<AuthDatabase, "query">,
): Promise<Product[]> {
    if (!ids.length) return [];
    if (process.env.CATALOG_MODE !== "live") return demoProductsById(ids);

    const result = await (database ?? db()).query<ProductRow>(
        pricing
            ? `WITH authorized AS (${authorizedPricing("$2", "$3")})
               SELECT ${scopedColumns("products")} FROM products ${pricingJoin("products")}
               WHERE active AND (NOT contract_only OR op.product_id IS NOT NULL) AND id=ANY($1::text[])`
            : `SELECT ${productColumns} FROM products WHERE active AND NOT contract_only AND id=ANY($1::text[])`,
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
    return (
        await cartProducts(
            rows.map(({ id }) => id),
            pricing,
        )
    ).filter(canPurchase);
}

export async function catalogDirectory(pricing: OrganizationPricing | null) {
    if (process.env.CATALOG_MODE !== "live")
        return {
            taxonomy: demoProducts.map(({ category, subcategory }) => ({
                category,
                subcategory: subcategory ?? "",
            })),
            brands: [...new Set(demoProducts.map(({ brand }) => brand))].sort(),
            suppliers: [
                ...new Set(demoProducts.map(({ supplier }) => supplier)),
            ].sort(),
        };

    const access = pricing
        ? `(NOT contract_only OR EXISTS (
             SELECT 1 FROM organization_product_prices op WHERE op.product_id=products.id
             AND op.organization_id IN (${authorizedPricing("$1", "$2")})))`
        : "NOT contract_only";
    const bindings = pricing ? [pricing.organizationId, pricing.userId] : [];
    const [taxonomy, brands, suppliers] = await Promise.all([
        db().query<{ category: string; subcategory: string }>(
            `SELECT DISTINCT category,subcategory FROM products WHERE active AND ${access} ORDER BY category,subcategory`,
            bindings,
        ),
        db().query<{ brand: string }>(
            `SELECT DISTINCT brand FROM products WHERE active AND brand <> '' AND ${access} ORDER BY brand`,
            bindings,
        ),
        db().query<{ supplier: string }>(
            `SELECT DISTINCT supplier FROM products WHERE active AND ${access} ORDER BY supplier`,
            bindings,
        ),
    ]);
    return {
        taxonomy: taxonomy.rows,
        brands: brands.rows.map(({ brand }) => brand),
        suppliers: suppliers.rows.map(({ supplier }) => supplier),
    };
}

export async function productAlternatives(
    product: Product,
    pricing: OrganizationPricing | null,
) {
    if (process.env.CATALOG_MODE !== "live")
        return { variants: [], substitutes: [] };
    const access = pricing
        ? `(NOT contract_only OR EXISTS (
             SELECT 1 FROM organization_product_prices op WHERE op.product_id=p.id
             AND op.organization_id IN (${authorizedPricing("$2", "$3")})))`
        : "NOT contract_only";
    const bindings = pricing
        ? [product.id, pricing.organizationId, pricing.userId]
        : [product.id];
    const [variants, substitutions] = await Promise.all([
        db().query<{ id: string }>(
            `SELECT p.id FROM products p WHERE p.active AND p.id <> $1
             AND p.variant_group=(SELECT variant_group FROM products WHERE id=$1)
             AND ${access} ORDER BY p.name,p.id LIMIT 30`,
            bindings,
        ),
        db().query<{ ids: unknown }>(
            `SELECT shopping_details->'substituteIds' AS ids FROM products p
             WHERE p.id=$1 AND p.active AND ${access}`,
            bindings,
        ),
    ]);
    const [related, substitutes] = await Promise.all([
        cartProducts(
            variants.rows.map(({ id }) => id),
            pricing,
        ),
        cartProducts(
            substitutionIds.parse(substitutions.rows[0]?.ids),
            pricing,
        ),
    ]);
    return { variants: related, substitutes: substitutes.filter(canPurchase) };
}

export async function catalogItemsByCode(
    codes: string[],
    pricing: OrganizationPricing | null,
) {
    if (process.env.CATALOG_MODE !== "live")
        return codes.flatMap((code) =>
            ["Grainger", "Staples"].flatMap((supplier) => {
                const product = demoProductBySku(supplier, code.toUpperCase());
                return product ? [product] : [];
            }),
        );
    const access = pricing
        ? `(NOT contract_only OR EXISTS (
             SELECT 1 FROM organization_product_prices op WHERE op.product_id=products.id
             AND op.organization_id IN (${authorizedPricing("$2", "$3")})))`
        : "NOT contract_only";
    const found = await db().query<{ id: string }>(
        `SELECT DISTINCT result.id FROM unnest($1::text[]) code
         CROSS JOIN LATERAL (
            SELECT id FROM products WHERE active AND ${access}
              AND (lower(sku)=code OR lower(part_number)=code)
            ORDER BY (lower(sku)=code) DESC,id
            LIMIT 51
         ) result`,
        pricing ? [codes, pricing.organizationId, pricing.userId] : [codes],
    );
    return cartProducts(
        found.rows.map(({ id }) => id),
        pricing,
    );
}
