import assert from "node:assert/strict";
import type { Pool } from "pg";

const orderCount = 20_000;
const pageSize = 25;
const path = "/admin/sandbox-orders";
const privateAddress = "Benchmark private shipping address";
const legacyOrderId = "b0000000-0000-4000-8000-000000000001";
const orderId = (number: number) =>
    `a0000000-0000-4000-8000-${String(number).padStart(12, "0")}`;

type DashboardRequest = (
    path: string,
    cookie?: string,
) => Promise<{ status: number; html: string }>;
type DashboardMeasurement = (
    scenario: string,
    requests: number,
    sample: (index: number) => Promise<unknown>,
) => Promise<void>;

async function seedOrders(
    database: Pool,
    issuer: string,
    historyOrderCount: number,
) {
    const {
        rows: [actor],
    } = await database.query<{ owner: string; administrator: string }>(
        `SELECT
            (SELECT id FROM app_users WHERE issuer=$1 AND subject='customer-0') AS owner,
            (SELECT id FROM app_users WHERE issuer=$1 AND subject='platform-admin-0') AS administrator`,
        [issuer],
    );
    assert.ok(actor.owner && actor.administrator);
    await database.query(
        `INSERT INTO orders (id,idempotency_key,status,subtotal_cents,is_sandbox,created_at)
         SELECT ('a0000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid,
                'benchmark-order-' || n, 'fulfillment_pending', 7389, true,
                timestamptz '2026-01-01 00:00:00Z' + n * interval '1 second'
         FROM generate_series(1,$1::int) AS n
         UNION ALL SELECT $2::uuid,'benchmark-legacy','accepted',1245,false,timestamptz '2026-01-02 00:00:00Z'`,
        [orderCount, legacyOrderId],
    );
    await database.query(
        `INSERT INTO sandbox_order_details (order_id,user_id,request_id,request_hash,shipping_snapshot)
         SELECT id,$1,id,'benchmark',jsonb_build_object('line1',$2::text) FROM orders WHERE is_sandbox`,
        [actor.owner, privateAddress],
    );
    await database.query(
        `INSERT INTO order_items (order_id,supplier,sku_snapshot,description_snapshot,uom_snapshot,quantity,unit_price_cents)
         SELECT id,'Grainger','DEMO-GR-001','Safety glasses fixture-' || right(id::text,5),'EA',2,1245 FROM orders WHERE is_sandbox
         UNION ALL SELECT id,'Staples','DEMO-ST-001','Multipurpose copy paper','CT',1,4899 FROM orders WHERE is_sandbox
         UNION ALL SELECT $1::uuid,'Grainger','LEGACY-001','Legacy item fixture-00001','EA',1,1245`,
        [legacyOrderId],
    );
    await database.query(
        `INSERT INTO sandbox_fulfillment_jobs (order_id,supplier)
         SELECT order_id,supplier FROM sandbox_order_details CROSS JOIN (VALUES ('Grainger'),('Staples')) AS s(supplier)`,
    );
    await database.query(
        `INSERT INTO sandbox_fulfillment_events (order_id,supplier,event_id,request_hash,actor_id,status,reason,carrier,tracking_number)
         SELECT order_id,s.supplier,gen_random_uuid(),'benchmark',$2,s.status,s.reason,s.carrier,s.tracking
         FROM sandbox_order_details CROSS JOIN (VALUES
           ('Grainger','acknowledged',NULL,NULL,NULL),
           ('Grainger','shipped',NULL,'Benchmark Carrier','BENCH-TRACK-001'),
           ('Staples','rejected','Benchmark shortage',NULL,NULL)
         ) AS s(supplier,status,reason,carrier,tracking)
         WHERE order_id = ANY($1::uuid[]) ORDER BY order_id, s.status`,
        [
            Array.from({ length: historyOrderCount }, (_, index) =>
                orderId(index + 1),
            ),
            actor.administrator,
        ],
    );
    await database.query("ANALYZE");
    console.log(
        `Seeded ${orderCount.toLocaleString("en-US")} sandbox orders and one legacy order`,
    );
}

function orderLinks(html: string) {
    return [
        ...html.matchAll(/href="\/admin\/sandbox-orders\/([a-f0-9-]{36})"/g),
    ].map((link) => link[1]);
}

function assertDenied(response: Awaited<ReturnType<DashboardRequest>>) {
    assert.ok([200, 404].includes(response.status));
    assert.ok(
        response.status === 404 ||
            response.html.includes("NEXT_HTTP_ERROR_FALLBACK;404"),
    );
    for (const content of [
        'aria-label="Sandbox orders"',
        'aria-label="Order lines"',
        "BENCH-TRACK-001",
        privateAddress,
    ]) {
        assert.ok(
            !response.html.includes(content),
            "denied response must omit protected order details",
        );
    }
}

export async function benchmarkSandboxOrders({
    database,
    issuer,
    admins,
    customers,
    fulfillment,
    read,
    run,
}: {
    database: Pool;
    issuer: string;
    admins: { cookie: string }[];
    customers: { cookie: string }[];
    fulfillment: { cookie: string };
    read: DashboardRequest;
    run: DashboardMeasurement;
}) {
    await seedOrders(database, issuer, admins.length);
    const verifyList = async (
        target: string,
        cookie: string,
        expected: string[],
    ) => {
        const response = await read(target, cookie);
        assert.equal(response.status, 200);
        assert.ok(response.html.includes('aria-label="Sandbox orders"'));
        assert.deepEqual(orderLinks(response.html), expected);
    };
    const expectedPage = (number: number) =>
        Array.from({ length: pageSize }, (_, index) =>
            orderId(orderCount - (number - 1) * pageSize - index),
        );
    const first = expectedPage(1);
    const deep = expectedPage(100);
    const empty = await read(`${path}?q=%25`, admins[0].cookie);
    assert.equal(empty.status, 200);
    assert.ok(empty.html.includes("No orders match this page"));
    assertDenied(await read(`${path}/${legacyOrderId}`, admins[0].cookie));
    assertDenied(await read(`${path}/${orderId(1)}`, customers[0].cookie));
    assertDenied(await read(path, fulfillment.cookie));
    assertDenied(await read(`${path}/${orderId(1)}`, fulfillment.cookie));

    await run("Sandbox orders first page", 40, (index) =>
        verifyList(path, admins[index % admins.length].cookie, first),
    );
    await run("Sandbox orders snapshot search", 40, (index) => {
        const sample = (index % admins.length) + 1;
        const term = `FIXTURE-${String(sample).padStart(5, "0")}`;
        return verifyList(
            `${path}?q=${term}`,
            admins[index % admins.length].cookie,
            [orderId(sample)],
        );
    });
    await run("Sandbox orders supplier search", 40, (index) =>
        verifyList(
            `${path}?q=Staples`,
            admins[index % admins.length].cookie,
            first,
        ),
    );
    await run("Sandbox orders page 100", 40, (index) =>
        verifyList(
            `${path}?page=100`,
            admins[index % admins.length].cookie,
            deep,
        ),
    );
    await run(
        "Sandbox order detail and fulfillment history",
        40,
        async (index) => {
            const sample = index % admins.length;
            const response = await read(
                `${path}/${orderId(sample + 1)}`,
                admins[sample].cookie,
            );
            assert.equal(response.status, 200);
            for (const content of [
                orderId(sample + 1),
                'aria-label="Order lines"',
                "DEMO-GR-001",
                "DEMO-ST-001",
                '<strong class="sandbox-status">shipped</strong>',
                '<strong class="sandbox-status">rejected</strong>',
                "BENCH-TRACK-001",
                "Benchmark shortage",
            ]) {
                assert.ok(
                    response.html.includes(content),
                    `order detail should show ${content}`,
                );
            }
            assert.ok(!response.html.includes(privateAddress));
        },
    );
    await run("Customer denied access to sandbox orders", 40, async (index) => {
        const sample = index % customers.length;
        const target =
            index % 2 === 0 ? `${path}/${orderId(sample + 1)}` : path;
        assertDenied(await read(target, customers[sample].cookie));
    });
}
