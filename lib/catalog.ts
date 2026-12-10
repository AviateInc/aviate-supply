import { createClient } from "redis";
import { db } from "./db";
import { demoProducts, type Product } from "./products";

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

export async function getCatalog(): Promise<{
    products: Product[];
    mode: "demo" | "live";
}> {
    if (process.env.CATALOG_MODE !== "live")
        return { products: demoProducts, mode: "demo" };

    // Cache public catalog only. Customer-specific prices must never share this key.
    const key = "catalog:public:usd:v1";

    try {
        const client = await cache();
        const hit = await client?.get(key);
        if (hit) return { products: JSON.parse(hit), mode: "live" };
    } catch {
        /* PostgreSQL remains authoritative. */
    }

    const result = await db().query(
        "SELECT id, sku, name, brand, supplier, category, price_cents, unit, art, color, description FROM products WHERE active = true ORDER BY name LIMIT 200",
    );

    const products = result.rows.map((row) => ({
        id: row.id,
        sku: row.sku,
        name: row.name,
        brand: row.brand,
        supplier: row.supplier,
        category: row.category,
        price: row.price_cents / 100,
        unit: row.unit,
        art: row.art,
        color: row.color,
        description: row.description,
    })) as Product[];

    try {
        const client = await cache();
        await client?.set(key, JSON.stringify(products), { EX: 60 });
    } catch {
        /* A cache outage must not fail the catalog. */
    }

    return { products, mode: "live" };
}

export async function cartProducts(ids: string[]): Promise<Product[]> {
    if (!ids.length) return [];
    if (process.env.CATALOG_MODE !== "live")
        return demoProducts.filter((product) => ids.includes(product.id));

    const result = await db().query(
        "SELECT id,sku,name,brand,supplier,category,price_cents,unit,art,color,description FROM products WHERE active=true AND id=ANY($1::text[])",
        [ids],
    );
    return result.rows.map((row) => ({
        id: row.id,
        sku: row.sku,
        name: row.name,
        brand: row.brand,
        supplier: row.supplier,
        category: row.category,
        price: row.price_cents / 100,
        unit: row.unit,
        art: row.art,
        color: row.color,
        description: row.description,
    })) as Product[];
}
