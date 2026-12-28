import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { Pool } from "pg";
import { decryptAuth, encryptAuth } from "../lib/auth/crypto";
import { createAccountSession, type AuthDatabase } from "../lib/auth/session";
import { sessionCookie, type AuthSettings } from "../lib/auth/settings";
import { priceCart } from "../lib/cart";
import { demoProductsById } from "../lib/demo-catalog";
import { checkoutPriceHash, sealSandboxReview } from "../lib/sandbox-orders";
import { processNextStaplesTestDispatch } from "../lib/staples-test-outbox";
import {
    migrateBenchmarkDatabase,
    withBenchmarkApp,
    withBenchmarkDatabase,
} from "./lib/benchmark";

const issuer = "http://127.0.0.1:1/realms/checkout-fixture";
const secret = randomBytes(32).toString("base64url");
const clientSecret = randomBytes(24).toString("base64url");
const organizationId = randomUUID();
const addressId = randomUUID();
const billingId = randomUUID();
const otherAddressId = randomUUID();
const items = [
    { id: "copy-paper", quantity: 1 },
    { id: "safety-glasses", quantity: 1 },
];
const subtotalCents = 6144;
const address = {
    label: "Shipping",
    recipient: "Checkout Fixture",
    company: "",
    line1: "100 Test Street",
    line2: "",
    city: "Sacramento",
    region: "CA",
    postalCode: "95814",
    country: "US",
    phone: "",
    instructions: "Use receiving door.",
    defaultShipping: true,
    defaultBilling: false,
};
const billingAddress = {
    ...address,
    label: "Billing",
    line1: "300 Billing Street",
    defaultShipping: false,
    defaultBilling: true,
};
const runtime = {
    AUTH_ENABLED: "true",
    AUTH_SECRET: secret,
    KEYCLOAK_ISSUER: issuer,
    KEYCLOAK_CLIENT_ID: "checkout-fixture",
    KEYCLOAK_CLIENT_SECRET: clientSecret,
    KEYCLOAK_ALLOW_HTTP: "true",
    KEYCLOAK_INTERNAL_ORIGIN: "",
    SANDBOX_ORDERS_ENABLED: "true",
};

function client(origin: string, cookie?: string) {
    return (path: string, body?: unknown, requestOrigin = origin) =>
        fetch(origin + path, {
            method: body === undefined ? "GET" : "POST",
            headers: {
                ...(cookie ? { cookie } : {}),
                ...(body === undefined
                    ? {}
                    : {
                          origin: requestOrigin,
                          "content-type": "application/json",
                      }),
            },
            body: body === undefined ? undefined : JSON.stringify(body),
            signal: AbortSignal.timeout(10_000),
        });
}

async function account(
    database: AuthDatabase,
    settings: AuthSettings,
    subject: string,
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
            sid: subject,
            tokenExpiresAt: new Date(Date.now() + 900_000),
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
    return { id: user.id, cookie: `${sessionCookie}=${token}` };
}

async function json(response: Response, status: number) {
    assert.equal(response.status, status, await response.clone().text());
    assert.equal(response.headers.get("cache-control"), "no-store");
    return response.json();
}

async function main() {
    await withBenchmarkDatabase("checkout", async (database, databaseUrl) => {
        await migrateBenchmarkDatabase(database);
        await database.query(
            "INSERT INTO organizations(id,name,kind) VALUES ($1,'Checkout fixture organization','buyer')",
            [organizationId],
        );
        const settings = {
            origin: "http://127.0.0.1",
            issuer,
            clientId: runtime.KEYCLOAK_CLIENT_ID,
            clientSecret,
            secret,
            allowHttp: true,
        };
        const buyer = await account(database, settings, "checkout-buyer");
        const other = await account(database, settings, "checkout-other");
        const addMembership = () =>
            database.query(
                "INSERT INTO organization_memberships(user_id,organization_id,role) VALUES ($1,$2,'buyer')",
                [buyer.id, organizationId],
            );
        await addMembership();

        await withBenchmarkApp(
            databaseUrl,
            { ...runtime, CATALOG_MODE: "demo" },
            async (origin) => {
                const send = client(origin, buyer.cookie);
                const outsider = client(origin, other.cookie);
                const guest = client(origin);
                const checkoutPath = `/checkout?organization=${organizationId}`;
                const reviewPath = `/api/checkout/review?organization=${organizationId}`;
                const confirmPath = "/api/checkout/confirm";
                let billingRevision = 1;
                const setCart = (revision: number, lines = items) =>
                    send("/api/cart", {
                        action: "replace",
                        ownerId: buyer.id,
                        revision,
                        catalogMode: "demo",
                        items: lines,
                    });
                const review = (
                    addressRevision: number,
                    cartRevision: number,
                    fields = {},
                ) =>
                    send(reviewPath, {
                        addressId,
                        addressRevision,
                        billingAddress: {
                            id: billingId,
                            revision: billingRevision,
                        },
                        cartRevision,
                        expectedSubtotalCents: subtotalCents,
                        ...fields,
                    });
                const confirm = (reviewToken: string) =>
                    send(confirmPath, { reviewToken });

                await json(
                    await send("/api/account/addresses", {
                        action: "create",
                        ownerId: buyer.id,
                        id: addressId,
                        address,
                    }),
                    200,
                );
                await json(
                    await outsider("/api/account/addresses", {
                        action: "create",
                        ownerId: other.id,
                        id: otherAddressId,
                        address: {
                            ...address,
                            line1: "Private outsider address",
                        },
                    }),
                    200,
                );
                await json(
                    await send("/api/account/addresses", {
                        action: "create",
                        ownerId: buyer.id,
                        id: billingId,
                        address: billingAddress,
                    }),
                    200,
                );
                assert.equal((await json(await setCart(0), 200)).revision, 1);
                const page = await send(checkoutPath);
                assert.equal(page.status, 200);
                const html = await page.text();
                assert.ok(
                    html.includes("Sandbox checkout") &&
                        html.includes(address.line1),
                );
                assert.ok(!html.includes("Private outsider address"));
                assert.ok(
                    html.includes("Saved billing address") &&
                        html.includes(billingAddress.line1),
                );
                await json(await guest(reviewPath, {}), 401);
                await json(
                    await send(reviewPath, {}, "https://unapproved.invalid"),
                    403,
                );
                await json(await send("/api/admin/sandbox-orders", {}), 403);
                await json(
                    await review(1, 1, { addressId: otherAddressId }),
                    409,
                );
                await json(
                    await review(1, 1, {
                        billingAddress: { id: otherAddressId, revision: 1 },
                    }),
                    409,
                );

                const first = await json(
                    await review(1, 1, {
                        expectedSubtotalCents: 100,
                        billingAddress: undefined,
                    }),
                    200,
                );
                assert.equal(first.pricesChanged, true);
                assert.equal(first.subtotalCents, subtotalCents);
                assert.equal(
                    first.organization,
                    "Checkout fixture organization",
                );
                assert.equal(first.address.id, addressId);
                assert.equal(first.billingAddress.id, addressId);
                await json(
                    await outsider(confirmPath, {
                        reviewToken: first.reviewToken,
                    }),
                    403,
                );
                await json(
                    await send("/api/account/addresses", {
                        action: "update",
                        ownerId: buyer.id,
                        id: addressId,
                        revision: 1,
                        address: { ...address, line1: "200 Test Street" },
                    }),
                    200,
                );
                await json(await confirm(first.reviewToken), 409);
                await json(await review(1, 1), 409);

                const staleBilling = await json(await review(2, 1), 200);
                assert.equal(staleBilling.billingAddress.id, billingId);
                await json(
                    await send("/api/account/addresses", {
                        action: "update",
                        ownerId: buyer.id,
                        id: billingId,
                        revision: 1,
                        address: {
                            ...billingAddress,
                            line1: "400 Billing Street",
                        },
                    }),
                    200,
                );
                await json(await confirm(staleBilling.reviewToken), 409);
                await json(await review(2, 1), 409);
                billingRevision = 2;

                const staleCart = await json(await review(2, 1), 200);
                assert.equal(
                    (
                        await json(
                            await setCart(1, [
                                { id: "copy-paper", quantity: 2 },
                            ]),
                            200,
                        )
                    ).revision,
                    2,
                );
                await json(await confirm(staleCart.reviewToken), 409);
                assert.equal((await json(await setCart(2), 200)).revision, 3);
                const current = await json(await review(2, 3), 200);
                const payload = await decryptAuth(
                    current.reviewToken,
                    secret,
                    "sandbox-checkout-review",
                );
                const binding = payload.review as Parameters<
                    typeof sealSandboxReview
                >[0];
                await json(
                    await confirm(
                        await encryptAuth(
                            {
                                review: {
                                    ...binding,
                                    billingAddress: undefined,
                                },
                            },
                            secret,
                            "sandbox-checkout-review",
                            1800,
                        ),
                    ),
                    409,
                );
                const { lines } = priceCart(
                    items,
                    demoProductsById(items.map(({ id }) => id)),
                );
                const changedLines = lines.map((line, index) => ({
                    ...line,
                    unitCents: line.unitCents + (index === 0 ? 1 : -1),
                }));
                await json(
                    await confirm(
                        await sealSandboxReview(
                            {
                                ...binding,
                                priceHash: checkoutPriceHash(changedLines),
                            },
                            secret,
                        ),
                    ),
                    409,
                );
                await json(
                    await confirm(
                        await sealSandboxReview(
                            {
                                ...binding,
                                items: [{ id: "removed-product", quantity: 1 }],
                            },
                            secret,
                        ),
                    ),
                    409,
                );

                await database.query(
                    "DELETE FROM organization_memberships WHERE user_id=$1 AND organization_id=$2",
                    [buyer.id, organizationId],
                );
                await json(await confirm(current.reviewToken), 409);
                await addMembership();
                const parallelReview = await json(await review(2, 3), 200);
                await json(
                    await confirm(
                        await encryptAuth(
                            { review: binding },
                            secret,
                            "sandbox-checkout-review",
                            -60,
                        ),
                    ),
                    409,
                );
                assert.equal(
                    (await database.query("SELECT id FROM orders")).rowCount,
                    0,
                );
                await database.query(`
                    CREATE FUNCTION reject_staples_outbox_fixture() RETURNS trigger LANGUAGE plpgsql AS $$
                    BEGIN RAISE EXCEPTION 'fixture outbox write failure'; END $$;
                    CREATE TRIGGER reject_staples_outbox_fixture BEFORE INSERT ON staples_test_dispatch_jobs
                    FOR EACH ROW EXECUTE FUNCTION reject_staples_outbox_fixture();
                `);
                try {
                    await json(await confirm(current.reviewToken), 503);
                    assert.deepEqual(
                        (
                            await database.query(`SELECT
                            (SELECT count(*)::int FROM orders) AS orders,
                            (SELECT count(*)::int FROM sandbox_fulfillment_jobs) AS suppliers,
                            (SELECT count(*)::int FROM staples_test_dispatch_jobs) AS dispatches`)
                        ).rows,
                        [{ orders: 0, suppliers: 0, dispatches: 0 }],
                    );
                    const cartAfterFailure = await json(
                        await send("/api/cart"),
                        200,
                    );
                    assert.equal(cartAfterFailure.revision, 3);
                    assert.equal(cartAfterFailure.items.length, 2);
                } finally {
                    await database.query(`
                        DROP TRIGGER reject_staples_outbox_fixture ON staples_test_dispatch_jobs;
                        DROP FUNCTION reject_staples_outbox_fixture();
                    `);
                }
                const responses = await Promise.all(
                    Array.from({ length: 6 }, () =>
                        confirm(current.reviewToken),
                    ),
                );
                assert.deepEqual(
                    responses.map(({ status }) => status).sort(),
                    [200, 200, 200, 200, 200, 201],
                );
                const receipts = await Promise.all(
                    responses.map((response) => response.json()),
                );
                const orderId = receipts[0].orderId;
                assert.ok(
                    receipts.every(
                        (receipt) =>
                            receipt.orderId === orderId &&
                            receipt.subtotalCents === subtotalCents,
                    ),
                );
                assert.equal(
                    (
                        await json(
                            await confirm(
                                await encryptAuth(
                                    { review: binding },
                                    secret,
                                    "sandbox-checkout-review",
                                    -60,
                                ),
                            ),
                            200,
                        )
                    ).orderId,
                    orderId,
                );
                await json(await confirm(parallelReview.reviewToken), 409);
                const consumed = await json(await send("/api/cart"), 200);
                assert.deepEqual(consumed.items, []);
                assert.equal(consumed.revision, 4);
                const order = (
                    await database.query(`SELECT o.id,o.is_sandbox,o.organization_id,d.shipping_snapshot,d.billing_snapshot
                FROM orders o JOIN sandbox_order_details d ON d.order_id=o.id`)
                ).rows;
                assert.equal(order.length, 1);
                assert.equal(order[0].id, orderId);
                assert.equal(order[0].is_sandbox, true);
                assert.equal(order[0].organization_id, organizationId);
                assert.equal(
                    order[0].shipping_snapshot.line1,
                    "200 Test Street",
                );
                assert.equal(
                    order[0].billing_snapshot.line1,
                    "400 Billing Street",
                );
                assert.ok(
                    !Object.hasOwn(order[0].billing_snapshot, "instructions"),
                );
                assert.equal(
                    (
                        await database.query(
                            "SELECT 1 FROM sandbox_fulfillment_jobs WHERE order_id=$1",
                            [orderId],
                        )
                    ).rowCount,
                    2,
                );
                assert.deepEqual(
                    (
                        await database.query(
                            "SELECT order_id,supplier,status,attempts FROM staples_test_dispatch_jobs",
                        )
                    ).rows,
                    [
                        {
                            order_id: orderId,
                            supplier: "Staples",
                            status: "pending",
                            attempts: 0,
                        },
                    ],
                );
                const workerPool = new Pool({
                    connectionString: databaseUrl,
                    max: 4,
                });
                try {
                    const identity = {
                        domain: "NetworkID",
                        identity: "checkout-fixture",
                    };
                    const admin = {
                        user: {
                            id: buyer.id,
                            email: "checkout-buyer@example.test",
                            name: "Fixture administrator",
                            emailVerified: true,
                        },
                        organizations: [],
                        roles: ["platform-admin"],
                    };
                    let transmissions = 0;
                    const runWorker = () =>
                        processNextStaplesTestDispatch(
                            admin,
                            {
                                credentials: {
                                    from: identity,
                                    to: identity,
                                    sender: identity,
                                    secret: "fixture-secret",
                                },
                                units: new Map([["carton", "CT"]]),
                                classifications: new Map([
                                    ["DEMO-ST-001", "14111507"],
                                ]),
                                transport: async () => {
                                    transmissions++;
                                    return {
                                        ok: true,
                                        xml: '<cXML><Response><Status code="200" text="OK"/></Response></cXML>',
                                    };
                                },
                            },
                            workerPool,
                        );
                    assert.deepEqual(
                        (await Promise.all([runWorker(), runWorker()])).filter(
                            Boolean,
                        ),
                        [
                            {
                                orderId,
                                status: "sent",
                                attempts: 1,
                                lastFailure: null,
                            },
                        ],
                    );
                    assert.equal(transmissions, 1);
                    console.log(
                        "PASS checkout stages one durable PO and competing workers transmit it once",
                    );
                } finally {
                    await workerPool.end();
                }
                console.log(
                    "PASS shipping and billing ownership, stale address/cart/pricing, unavailable items, membership and six concurrent confirmations of one sandbox order",
                );
                const reorderPath = `/api/account/orders/${orderId}/reorder`;
                const beforeReorder = await json(
                    await setCart(4, [
                        { id: "copy-paper", quantity: 3 },
                        { id: "work-gloves", quantity: 1 },
                    ]),
                    200,
                );
                const draft = await json(
                    await send(reorderPath, { action: "preview" }),
                    200,
                );
                assert.equal(
                    draft.lines.find(
                        ({ sku }: { sku: string }) => sku === "DEMO-GR-001",
                    ).currentCents,
                    1245,
                );
                const add = {
                    action: "add",
                    mergeId: randomUUID(),
                    preview: draft.preview,
                };
                await json(await send(reorderPath, add), 200);
                await json(await send(reorderPath, add), 200);
                const reordered = await json(await send("/api/cart"), 200);
                assert.equal(reordered.revision, beforeReorder.revision + 1);
                assert.deepEqual(reordered.items, [
                    { id: "copy-paper", quantity: 3 },
                    { id: "safety-glasses", quantity: 1 },
                    { id: "work-gloves", quantity: 1 },
                ]);
            },
        );

        await database.query(`INSERT INTO products (id,sku,name,supplier,category,unit,uom,price_cents,active)
            VALUES ('live-checkout-fixture','LIVE-CHECKOUT','Live checkout fixture','Grainger','Office','each','EA',3200,true)`);
        await database.query(
            "INSERT INTO organization_product_prices(organization_id,product_id,unit_price_cents) VALUES ($1,'live-checkout-fixture',1900)",
            [organizationId],
        );
        await withBenchmarkApp(
            databaseUrl,
            { ...runtime, CATALOG_MODE: "live" },
            async (origin) => {
                const send = client(origin, buyer.cookie);
                await json(
                    await send("/api/cart", {
                        action: "replace",
                        ownerId: buyer.id,
                        revision: 0,
                        catalogMode: "live",
                        items: [{ id: "live-checkout-fixture", quantity: 2 }],
                    }),
                    200,
                );
                const live = await json(
                    await send(
                        `/api/checkout/review?organization=${organizationId}`,
                        {
                            addressId,
                            addressRevision: 2,
                            billingAddress: { id: billingId, revision: 2 },
                            cartRevision: 1,
                            expectedSubtotalCents: 3800,
                        },
                    ),
                    200,
                );
                assert.equal(live.subtotalCents, 3800);
                assert.equal(live.billingAddress.line1, "400 Billing Street");
                assert.equal(live.reviewToken, null);
                await json(await send("/api/checkout/confirm", {}), 404);
                assert.equal(
                    (await database.query("SELECT id FROM orders")).rowCount,
                    1,
                );
                console.log(
                    "PASS live review uses contract prices and creates no live order",
                );

                const {
                    rows: [savedOrder],
                } = await database.query<{ id: string }>(
                    "SELECT id FROM orders",
                );
                const detailPath = `/account/orders/${savedOrder.id}`;
                const outsider = client(origin, other.cookie);
                const reorderPath = `/api${detailPath}/reorder`;
                await database.query(`INSERT INTO products (id,sku,name,supplier,category,unit,uom,price_cents,active)
                  VALUES ('live-paper','DEMO-ST-001','Current paper','Staples','Office','each','EA',5900,true),
                         ('wrong-supplier','DEMO-ST-001','Unmatched paper','Grainger','Office','each','EA',100,true),
                         ('inactive-glasses','DEMO-GR-001','Inactive glasses','Grainger','Office','each','EA',100,false)`);
                await database.query(
                    "INSERT INTO organization_product_prices(organization_id,product_id,unit_price_cents) VALUES ($1,'live-paper',4200)",
                    [organizationId],
                );
                const preview = await json(
                    await send(reorderPath, { action: "preview" }),
                    200,
                );
                assert.equal(preview.organization, organizationId);
                const paper = preview.lines.find(
                    ({ sku }: { sku: string }) => sku === "DEMO-ST-001",
                );
                assert.equal(paper.productId, "live-paper");
                assert.equal(paper.previousCents, 4899);
                assert.equal(paper.currentCents, 4200);
                assert.equal(
                    preview.lines.find(
                        ({ sku }: { sku: string }) => sku === "DEMO-GR-001",
                    ).currentCents,
                    null,
                );
                await json(
                    await send(
                        reorderPath,
                        { action: "preview" },
                        "https://unapproved.invalid",
                    ),
                    403,
                );
                await database.query(
                    "UPDATE organization_product_prices SET unit_price_cents=4300 WHERE organization_id=$1 AND product_id='live-paper'",
                    [organizationId],
                );
                await json(
                    await send(reorderPath, {
                        action: "add",
                        mergeId: randomUUID(),
                        preview: preview.preview,
                    }),
                    409,
                );
                const refreshed = await json(
                    await send(reorderPath, { action: "preview" }),
                    200,
                );
                await json(
                    await send(reorderPath, {
                        action: "add",
                        mergeId: randomUUID(),
                        preview: refreshed.preview,
                    }),
                    200,
                );
                const reordered = await json(await send("/api/cart"), 200);
                assert.equal(reordered.subtotalCents, 8100);
                assert.deepEqual(reordered.items, [
                    { id: "live-checkout-fixture", quantity: 2 },
                    { id: "live-paper", quantity: 1 },
                ]);
                assert.equal(
                    (await database.query("SELECT id FROM orders")).rowCount,
                    1,
                );
                await database.query(
                    "INSERT INTO organization_memberships(user_id,organization_id,role) VALUES ($1,$2,'buyer')",
                    [other.id, organizationId],
                );
                await database.query(
                    "DELETE FROM organization_memberships WHERE user_id=$1 AND organization_id=$2",
                    [buyer.id, organizationId],
                );
                const publicPreview = await json(
                    await send(reorderPath, { action: "preview" }),
                    200,
                );
                assert.equal(publicPreview.organization, "public");
                assert.equal(
                    publicPreview.lines.find(
                        ({ sku }: { sku: string }) => sku === "DEMO-ST-001",
                    ).currentCents,
                    5900,
                );
                await json(
                    await outsider(reorderPath, { action: "preview" }),
                    404,
                );
                await json(
                    await outsider(reorderPath, {
                        action: "add",
                        mergeId: randomUUID(),
                        preview: refreshed.preview,
                    }),
                    404,
                );
                console.log(
                    "PASS current-price reorder, unavailable SKU exclusion, merge replay, and account ownership",
                );
                const legacyId = randomUUID();
                await database.query(
                    `WITH added AS (
                        INSERT INTO orders(idempotency_key,status,subtotal_cents,is_sandbox,created_at)
                        SELECT 'history-fixture-' || n,'accepted',100,true,timestamptz '2025-01-01 00:00:00Z'-n*interval '1 day' FROM generate_series(1,25) n
                        RETURNING id
                    ) INSERT INTO sandbox_order_details(order_id,user_id,request_id,request_hash,shipping_snapshot)
                    SELECT id,$1,id,'history-fixture','{}' FROM added`,
                    [buyer.id],
                );
                await database.query(
                    "INSERT INTO orders(id,idempotency_key,status,subtotal_cents) VALUES ($1,'history-legacy','accepted',100)",
                    [legacyId],
                );
                await database.query(
                    "INSERT INTO sandbox_order_details(order_id,user_id,request_id,request_hash,shipping_snapshot) VALUES ($1,$2,$1,'legacy','{}')",
                    [legacyId, buyer.id],
                );
                await database.query(
                    `INSERT INTO sandbox_fulfillment_events(order_id,supplier,event_id,request_hash,actor_id,status,reason,carrier,tracking_number)
                     VALUES ($1,'Grainger',gen_random_uuid(),'test',$2,'acknowledged',NULL,NULL,NULL),
                            ($1,'Grainger',gen_random_uuid(),'test',$2,'shipped',NULL,'Test Carrier','TEST-TRACK-42'),
                            ($1,'Staples',gen_random_uuid(),'test',$2,'rejected','STAFF-ONLY-REASON',NULL,NULL)`,
                    [savedOrder.id, other.id],
                );

                const list = await send("/account/orders");
                assert.equal(list.status, 200);
                const listHtml = await list.text();
                assert.equal(
                    listHtml.match(/href="\/account\/orders\/[a-f0-9-]{36}"/g)
                        ?.length,
                    25,
                );
                assert.ok(
                    listHtml.includes(detailPath) &&
                        !listHtml.includes(legacyId),
                );
                assert.match(
                    await (await send("/account/orders?page=2")).text(),
                    /Page <!-- -->2/,
                );
                const search = await (
                    await send("/account/orders?q=copy+paper")
                ).text();
                assert.equal(
                    search.match(/href="\/account\/orders\/[a-f0-9-]{36}"/g)
                        ?.length,
                    1,
                );
                assert.ok(search.includes(detailPath));

                const detail = await send(detailPath);
                assert.equal(detail.status, 200);
                const detailHtml = await detail.text();
                for (const text of [
                    "Multipurpose copy paper",
                    "Shipped",
                    "Test Carrier",
                    "TEST-TRACK-42",
                    "Rejected by supplier",
                ])
                    assert.ok(detailHtml.includes(text));
                for (const text of [
                    "STAFF-ONLY-REASON",
                    "200 Test Street",
                    "400 Billing Street",
                    "checkout-other",
                ])
                    assert.ok(!detailHtml.includes(text));

                const publicRequest = await fetch(origin + detailPath, {
                    redirect: "manual",
                    signal: AbortSignal.timeout(10_000),
                });
                assert.match(
                    publicRequest.headers.get("location") ??
                        (await publicRequest.text()),
                    /\/sign-in\?returnTo=%2Faccount%2Forders/,
                );
                for (const denied of [
                    await outsider(detailPath),
                    await send(`/account/orders/${legacyId}`),
                    await send("/account/orders/bad-id"),
                ]) {
                    const html = await denied.text();
                    assert.ok(
                        denied.status === 404 ||
                            html.includes("NEXT_HTTP_ERROR_FALLBACK;404"),
                    );
                    assert.ok(!html.includes("TEST-TRACK-42"));
                }
                assert.ok(
                    !(
                        await (await outsider("/account/orders")).text()
                    ).includes(detailPath),
                );

                const { rows: boundaries } = await database.query<{
                    id: string;
                    idempotency_key: string;
                }>(
                    `INSERT INTO orders (idempotency_key,status,subtotal_cents,is_sandbox,created_at)
                     VALUES ('filter-before','cancelled',100,true,'2026-03-08 07:59:59.999999+00'),
                            ('filter-start','cancelled',100,true,'2026-03-08 08:00:00+00'),
                            ('filter-last','accepted',100,true,'2026-03-09 06:59:59.999999+00'),
                            ('filter-next','cancelled',100,true,'2026-03-09 07:00:00+00'),
                            ('filter-foreign','cancelled',100,true,'2026-03-08 17:00:00+00')
                     RETURNING id,idempotency_key`,
                );
                await database.query(
                    `INSERT INTO sandbox_order_details (order_id,user_id,request_id,request_hash,shipping_snapshot)
                     SELECT id,CASE WHEN idempotency_key='filter-foreign' THEN $2::uuid ELSE $1::uuid END,id,'filter-fixture','{}'
                     FROM orders WHERE starts_with(idempotency_key,'filter-')`,
                    [buyer.id, other.id],
                );
                await database.query(
                    `INSERT INTO order_items (order_id,supplier,sku_snapshot,description_snapshot,uom_snapshot,quantity,unit_price_cents)
                     SELECT id,'Grainger','FILTER-001','Order filter fixture','EA',1,100 FROM orders
                     WHERE starts_with(idempotency_key,'filter-') OR starts_with(idempotency_key,'history-fixture-')`,
                );
                const orderLinks = (html: string) =>
                    [
                        ...html.matchAll(
                            /href="\/account\/orders\/([a-f0-9-]{36})"/g,
                        ),
                    ].map(([, id]) => id);
                const boundaryId = (name: string) =>
                    boundaries.find(
                        ({ idempotency_key }) =>
                            idempotency_key === `filter-${name}`,
                    )?.id;
                const day = "from=2026-03-08&to=2026-03-08";
                assert.deepEqual(
                    orderLinks(
                        await (
                            await send(`/account/orders?q=FILTER-001&${day}`)
                        ).text(),
                    ),
                    [boundaryId("last"), boundaryId("start")],
                );
                assert.deepEqual(
                    orderLinks(
                        await (
                            await send(
                                `/account/orders?q=FILTER-001&status=cancelled&${day}`,
                            )
                        ).text(),
                    ),
                    [boundaryId("start")],
                );
                assert.deepEqual(
                    orderLinks(
                        await (
                            await send(
                                "/account/orders?status=cancelled&to=2026-03-08",
                            )
                        ).text(),
                    ),
                    [boundaryId("start"), boundaryId("before")],
                );
                assert.deepEqual(
                    orderLinks(
                        await (
                            await send(
                                "/account/orders?status=cancelled&from=2026-03-08",
                            )
                        ).text(),
                    ),
                    [boundaryId("next"), boundaryId("start")],
                );
                const filterPage = await (
                    await send(
                        "/account/orders?q=FILTER-001&status=accepted&from=2000-01-01&to=2099-12-31",
                    )
                ).text();
                assert.equal(orderLinks(filterPage).length, 25);
                const next = filterPage.match(
                    /href="([^"]+)"[^>]*>Next<\/a>/,
                )?.[1];
                assert.ok(next);
                const nextUrl = new URL(next.replaceAll("&amp;", "&"), origin);
                assert.deepEqual(Object.fromEntries(nextUrl.searchParams), {
                    page: "2",
                    q: "FILTER-001",
                    status: "accepted",
                    from: "2000-01-01",
                    to: "2099-12-31",
                });
                assert.equal(
                    orderLinks(
                        await (
                            await send(nextUrl.pathname + nextUrl.search)
                        ).text(),
                    ).length,
                    1,
                );
                for (const [filter, reason] of [
                    ["from=2026-02-30", "Enter valid start and end dates."],
                    [
                        "from=2026-03-09&to=2026-03-08",
                        "The start date must be on or before the end date.",
                    ],
                    ["status=invalid", "Select a valid order status."],
                ]) {
                    const invalid = await (
                        await send(`/account/orders?${filter}`)
                    ).text();
                    assert.ok(invalid.includes(reason));
                    assert.deepEqual(orderLinks(invalid), []);
                }
                console.log(
                    "PASS customer order history, search, Pacific date and status filters, pagination, shipment updates and ownership boundaries",
                );
            },
        );
    });
}

main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
});
