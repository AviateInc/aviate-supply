import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { createClient } from "redis";
import { createAccountSession, type AuthDatabase } from "../lib/auth/session";
import { sessionCookie, type AuthSettings } from "../lib/auth/settings";
import { pricingHref } from "../lib/catalog-query";
import { money } from "../lib/products";
import {
    measure,
    migrateBenchmarkDatabase,
    withBenchmarkApp,
    withBenchmarkDatabase,
    withBenchmarkRedis,
} from "./lib/benchmark";

const alpha = randomUUID();
const beta = randomUUID();
const product = "fixture-001";
const sku = "PRICE-001";
const items = [{ id: product, quantity: 2 }];
const publicPrice = 5001;
const alphaPrice = 2300;
const betaPrice = 8700;
const issuer = "http://127.0.0.1:1/realms/pricing-benchmark";
const concurrency = 8;

async function buyer(
    database: AuthDatabase,
    settings: AuthSettings,
    subject: string,
    organizationIds: string[],
) {
    const token = await createAccountSession(
        settings,
        {
            issuer,
            subject,
            name: subject,
            email: `${subject}@example.test`,
            emailVerified: true,
            roles: ["customer"],
            tokenExpiresAt: new Date(Date.now() + 900_000),
            sid: subject,
        },
        {
            access_token: "fixture-access-token",
            token_type: "bearer",
            expires_in: 900,
        },
        undefined,
        database,
    );
    const {
        rows: [user],
    } = await database.query<{ id: string }>(
        "SELECT id FROM app_users WHERE issuer=$1 AND subject=$2",
        [issuer, subject],
    );
    await database.query(
        `INSERT INTO organization_memberships(organization_id,user_id,role)
         SELECT organization_id,$1,'buyer' FROM unnest($2::uuid[]) AS organization_id`,
        [user.id, organizationIds],
    );
    return { id: user.id, cookie: `${sessionCookie}=${token}` };
}

function client(origin: string, cookie?: string) {
    return (path: string, body?: unknown) =>
        fetch(origin + path, {
            headers: {
                ...(cookie ? { cookie } : {}),
                ...(body !== undefined
                    ? { origin, "content-type": "application/json" }
                    : {}),
            },
            method: body === undefined ? "GET" : "POST",
            body: body === undefined ? undefined : JSON.stringify(body),
            signal: AbortSignal.timeout(10_000),
        });
}

type Client = ReturnType<typeof client>;

async function storefront(send: Client, path: string) {
    const response = await send(path);
    assert.equal(response.status, 200, path);
    return response.text();
}

function checkPrice(html: string, cents: number) {
    const card = [
        ...html.matchAll(
            /<article class="product-card">([\s\S]*?)<\/article>/g,
        ),
    ].find(([, content]) =>
        content.includes(`class="product-sku">${sku}</span>`),
    );
    assert.ok(card, "the fixture product is rendered");
    assert.ok(
        card[1].includes(`class="price">${money(cents)}`),
        `the fixture product costs ${money(cents)}`,
    );
}

function listedSkus(html: string) {
    return [...html.matchAll(/class="product-sku">([^<]+)<\/span>/g)].map(
        ([, value]) => value,
    );
}

async function checkLookup(
    send: Client,
    expected: number,
    organization?: string,
) {
    const response = await send(
        pricingHref("/api/catalog/items", organization),
        [product, "fixture-002"],
    );
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const { products } = await response.json();
    assert.equal(
        products.find(({ id }: { id: string }) => id === product)?.price,
        expected / 100,
    );
    assert.equal(
        products.find(({ id }: { id: string }) => id === "fixture-002")?.price,
        50.02,
    );
}

async function checkSavedCart(
    send: Client,
    expected: number,
    organization?: string,
) {
    const response = await send(pricingHref("/api/cart", organization));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const cart = await response.json();
    assert.equal(cart.subtotalCents, expected * 2);
    assert.equal(cart.products[0]?.price, expected / 100);
}

async function checkQuote(
    send: Client,
    expected: number,
    organization?: string,
    expectedSubtotalCents = expected * 2,
) {
    const response = await send(
        pricingHref("/api/checkout/quote", organization),
        {
            items,
            expectedSubtotalCents,
        },
    );
    assert.equal(
        response.status,
        expectedSubtotalCents === expected * 2 ? 200 : 409,
    );
    assert.equal(response.headers.get("cache-control"), "no-store");
    const quote = await response.json();
    assert.equal(quote.subtotalCents, expected * 2);
    assert.deepEqual(quote.lines, [{ ...items[0], unitCents: expected }]);
}

async function main() {
    await withBenchmarkDatabase("pricing", async (database, databaseUrl) => {
        await migrateBenchmarkDatabase(database);
        await database.query(
            "INSERT INTO organizations(id,name,kind) VALUES ($1,'Alpha benchmark','buyer'),($2,'Beta benchmark','buyer')",
            [alpha, beta],
        );
        await database.query(`INSERT INTO products (id,sku,name,supplier,category,unit,uom,price_cents,active)
            SELECT 'fixture-' || suffix, 'PRICE-' || suffix, 'Pricing fixture ' || suffix,
                   'Grainger', 'Test supplies','each','EA',5000+n,true
            FROM generate_series(1,40) n CROSS JOIN LATERAL (SELECT lpad(n::text,3,'0') AS suffix) serial`);
        await database.query(
            `INSERT INTO organization_product_prices(organization_id,product_id,unit_price_cents)
            VALUES ($1,$3,$4),($2,$3,$5),($1,'fixture-030',2000),($2,'fixture-030',9000),($1,'fixture-040',5023)`,
            [alpha, beta, product, alphaPrice, betaPrice],
        );
        const secret = randomBytes(32).toString("base64url");
        const clientSecret = randomBytes(24).toString("base64url");
        await withBenchmarkRedis("pricing", (redisUrl) =>
            withBenchmarkApp(
                databaseUrl,
                {
                    CATALOG_MODE: "live",
                    AUTH_ENABLED: "true",
                    AUTH_SECRET: secret,
                    KEYCLOAK_ISSUER: issuer,
                    KEYCLOAK_CLIENT_ID: "pricing-benchmark",
                    KEYCLOAK_CLIENT_SECRET: clientSecret,
                    KEYCLOAK_ALLOW_HTTP: "true",
                    KEYCLOAK_INTERNAL_ORIGIN: "",
                    REDIS_URL: redisUrl,
                },
                async (origin) => {
                    const auth = {
                        origin,
                        issuer,
                        clientId: "pricing-benchmark",
                        clientSecret,
                        secret,
                        allowHttp: true,
                    };
                    const alice = await buyer(database, auth, "alice", [alpha]);
                    const bob = await buyer(database, auth, "bob", [beta]);
                    const mixed = await buyer(database, auth, "mixed", [
                        alpha,
                        beta,
                    ]);
                    const publicClient = client(origin);
                    const a = client(origin, alice.cookie);
                    const b = client(origin, bob.cookie);
                    const both = client(origin, mixed.cookie);

                    checkPrice(
                        await storefront(publicClient, "/"),
                        publicPrice,
                    );
                    const cache = createClient({ url: redisUrl });
                    await cache.connect();
                    try {
                        const cached = JSON.parse(
                            (await cache.get("catalog:public:usd:v3:first")) ??
                                "null",
                        );
                        assert.equal(
                            cached?.products[0]?.price,
                            publicPrice / 100,
                        );
                        for (const [send, user, expected] of [
                            [a, alice, alphaPrice],
                            [b, bob, betaPrice],
                        ] as const) {
                            const response = await send("/api/cart", {
                                action: "replace",
                                ownerId: user.id,
                                catalogMode: "live",
                                revision: 0,
                                items,
                            });
                            assert.equal(response.status, 200);
                            assert.equal(
                                (await response.json()).subtotalCents,
                                expected * 2,
                            );
                        }

                        const pricedPage = await storefront(
                            a,
                            "/?q=Pricing+fixture&sort=low",
                        );
                        assert.ok(pricedPage.includes("Alpha benchmark"));
                        assert.ok(!pricedPage.includes("Beta benchmark"));
                        assert.deepEqual(listedSkus(pricedPage).slice(0, 2), [
                            "PRICE-030",
                            sku,
                        ]);
                        const next = await storefront(
                            a,
                            `/?q=Pricing+fixture&sort=low&after=fixture-023&organization=${alpha}`,
                        );
                        assert.deepEqual(listedSkus(next).slice(0, 2), [
                            "PRICE-040",
                            "PRICE-024",
                        ]);
                        const previous = await storefront(
                            a,
                            `/?q=Pricing+fixture&sort=low&before=fixture-040&organization=${alpha}`,
                        );
                        assert.deepEqual(
                            listedSkus(previous),
                            listedSkus(pricedPage),
                        );
                        assert.deepEqual(
                            listedSkus(
                                await storefront(
                                    b,
                                    `/?sort=high&organization=${beta}`,
                                ),
                            ).slice(0, 2),
                            ["PRICE-030", sku],
                        );

                        const contexts = [
                            {
                                send: publicClient,
                                cents: publicPrice,
                                organization: undefined,
                            },
                            {
                                send: publicClient,
                                cents: publicPrice,
                                organization: alpha,
                            },
                            {
                                send: a,
                                cents: alphaPrice,
                                organization: undefined,
                            },
                            {
                                send: b,
                                cents: betaPrice,
                                organization: undefined,
                            },
                            { send: a, cents: publicPrice, organization: beta },
                            {
                                send: a,
                                cents: publicPrice,
                                organization: "public",
                            },
                            {
                                send: both,
                                cents: publicPrice,
                                organization: undefined,
                            },
                            {
                                send: both,
                                cents: alphaPrice,
                                organization: alpha,
                            },
                            {
                                send: both,
                                cents: betaPrice,
                                organization: beta,
                            },
                        ];
                        const result = await measure(
                            72,
                            concurrency,
                            async (index) => {
                                const { send, cents, organization } =
                                    contexts[index % contexts.length];
                                checkPrice(
                                    await storefront(
                                        send,
                                        pricingHref("/", organization),
                                    ),
                                    cents,
                                );
                                await checkLookup(send, cents, organization);
                                if (send === a || send === b)
                                    await checkSavedCart(
                                        send,
                                        cents,
                                        organization,
                                    );
                            },
                        );
                        console.log(
                            JSON.stringify({
                                scenario:
                                    "organization price isolation across the storefront and cart",
                                concurrency,
                                ...result,
                            }),
                        );
                        assert.equal(result.failures, 0);
                        assert.deepEqual(
                            JSON.parse(
                                (await cache.get(
                                    "catalog:public:usd:v3:first",
                                )) ?? "null",
                            ),
                            cached,
                        );

                        await checkQuote(a, alphaPrice);
                        await checkQuote(b, betaPrice);
                        await checkQuote(publicClient, publicPrice);
                        assert.equal(
                            (
                                await a(
                                    `/api/checkout/quote?organization=${beta}`,
                                    {
                                        items,
                                        expectedSubtotalCents: betaPrice * 2,
                                    },
                                )
                            ).status,
                            403,
                        );
                        await database.query(
                            "UPDATE organization_product_prices SET unit_price_cents=2400 WHERE organization_id=$1 AND product_id=$2",
                            [alpha, product],
                        );
                        await checkQuote(a, 2400, alpha, alphaPrice * 2);
                        await checkSavedCart(a, 2400, alpha);
                        await database.query(
                            "DELETE FROM organization_memberships WHERE organization_id=$1 AND user_id=$2",
                            [alpha, alice.id],
                        );
                        await checkLookup(a, publicPrice, alpha);
                        await checkSavedCart(a, publicPrice, alpha);
                        assert.equal(
                            (
                                await a(
                                    `/api/checkout/quote?organization=${alpha}`,
                                    { items, expectedSubtotalCents: 4800 },
                                )
                            ).status,
                            403,
                        );
                        assert.equal(
                            (await a("/api/checkout", { items })).status,
                            503,
                        );
                        assert.equal(
                            (await database.query("SELECT 1 FROM orders"))
                                .rowCount,
                            0,
                        );
                        console.log(
                            "PASS public cache, effective-price pagination, quote revalidation, and membership revocation",
                        );
                    } finally {
                        await cache.quit();
                    }
                },
            ),
        );
    });
}

main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
});
