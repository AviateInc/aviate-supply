import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { createTestPostgres } from "./support/postgres";
import { ZodError } from "zod";
import { AccessDenied } from "../lib/auth/permissions";
import type { AccountSession, AuthDatabase } from "../lib/auth/session";
import { getAccountOrder } from "../lib/account-orders";
import { packageProgress, recordSandboxPackage } from "../lib/sandbox-packages";
import {
    nextSandboxFulfillmentStatuses,
    recordSandboxFulfillment,
    SandboxFulfillmentNotFound,
} from "../lib/sandbox-fulfillment";
import {
    createSandboxOrder,
    SandboxOrderConflict,
} from "../lib/sandbox-orders";
import {
    getSandboxOrder,
    listSandboxOrders,
} from "../lib/sandbox-order-workspace";

test("sandbox intake snapshots an order and queues each supplier once, with scoped replay and atomic rollback", async (context) => {
    const pg = createTestPostgres();
    let failQueue = false;

    const query = async (text: string, values?: unknown[]) => {
        if (
            failQueue &&
            text.startsWith("INSERT INTO sandbox_fulfillment_jobs")
        )
            throw new Error("Injected queue failure");
        const result = await pg.query(text, values);
        return {
            rows: result.rows,
            rowCount: result.affectedRows ?? result.rows.length,
        };
    };

    const database = {
        query,
        connect: async () => ({ query, release() {} }),
    } as unknown as AuthDatabase;
    const ownerId = randomUUID();
    const otherId = randomUUID();
    const addressId = randomUUID();
    const otherAddressId = randomUUID();

    const session = (id: string, role: string): AccountSession => ({
        user: {
            id,
            name: "Fixture",
            email: "fixture@example.invalid",
            emailVerified: true,
        },
        roles: [role],
        organizations: [],
    });

    const admin = session(ownerId, "platform-admin");
    const otherAdmin = session(otherId, "platform-admin");

    const command = {
        requestId: randomUUID(),
        addressId,
        addressRevision: 1,
        expectedSubtotalCents: 9264,
        items: [
            { id: "safety-glasses", quantity: 2, price: 0 },
            { id: "work-gloves", quantity: 1 },
            { id: "copy-paper", quantity: 1 },
        ],
    };

    try {
        const directory = new URL("../db/", import.meta.url);
        for (const file of (await readdir(directory))
            .filter((name) => name.endsWith(".sql"))
            .sort()) {
            if (file === "009-sandbox-orders.sql")
                await pg.exec(
                    "INSERT INTO orders(idempotency_key,status,subtotal_cents) VALUES ('legacy','accepted',100)",
                );
            await pg.exec(await readFile(new URL(file, directory), "utf8"));
        }

        assert.deepEqual((await query("SELECT is_sandbox FROM orders")).rows, [
            { is_sandbox: false },
        ]);

        for (const [id, savedAddress] of [
            [ownerId, addressId],
            [otherId, otherAddressId],
        ]) {
            await query(
                `INSERT INTO app_users(id,issuer,subject,email,display_name,email_verified)
                 VALUES ($1,'fixture',$2,'fixture@example.invalid','Fixture',true)`,
                [id, id],
            );
            await query(
                `INSERT INTO account_addresses(id,user_id,label,recipient,line1,city,region,postal_code,country,create_hash)
                 VALUES ($1,$2,'Fixture','Test receiving','100 Test Street','Sacramento','CA','95814','US','fixture')`,
                [savedAddress, id],
            );
        }

        await assert.rejects(
            () =>
                createSandboxOrder(
                    session(ownerId, "fulfillment"),
                    command,
                    database,
                ),
            AccessDenied,
        );
        await assert.rejects(
            () => createSandboxOrder(otherAdmin, command, database),
            SandboxOrderConflict,
        );
        await assert.rejects(
            () =>
                createSandboxOrder(
                    admin,
                    { ...command, addressRevision: 2 },
                    database,
                ),
            SandboxOrderConflict,
        );
        await assert.rejects(
            () =>
                createSandboxOrder(
                    admin,
                    { ...command, expectedSubtotalCents: 0 },
                    database,
                ),
            SandboxOrderConflict,
        );

        assert.equal(
            (await query("SELECT * FROM sandbox_order_details")).rows.length,
            0,
        );

        const counts = async () =>
            (
                await query(`SELECT
            (SELECT count(*)::int FROM orders WHERE is_sandbox) AS orders,
            (SELECT count(*)::int FROM sandbox_order_details) AS snapshots,
            (SELECT count(*)::int FROM order_items) AS items,
            (SELECT count(*)::int FROM sandbox_fulfillment_jobs) AS jobs`)
            ).rows[0];

        failQueue = true;

        await assert.rejects(
            () => createSandboxOrder(admin, command, database),
            /Injected queue failure/,
        );
        assert.deepEqual(await counts(), {
            orders: 0,
            snapshots: 0,
            items: 0,
            jobs: 0,
        });
        failQueue = false;

        const receipt = await createSandboxOrder(admin, command, database);
        assert.deepEqual(receipt, {
            orderId: receipt.orderId,
            subtotalCents: 9264,
            suppliers: ["Grainger", "Staples"],
            replayed: false,
        });
        assert.deepEqual(await counts(), {
            orders: 1,
            snapshots: 1,
            items: 3,
            jobs: 2,
        });

        const lines = await query(
            "SELECT sku_snapshot, quantity, unit_price_cents FROM order_items WHERE order_id=$1 ORDER BY sku_snapshot",
            [receipt.orderId],
        );

        assert.deepEqual(lines.rows, [
            {
                sku_snapshot: "DEMO-GR-001",
                quantity: 2,
                unit_price_cents: 1245,
            },
            {
                sku_snapshot: "DEMO-GR-003",
                quantity: 1,
                unit_price_cents: 1875,
            },
            {
                sku_snapshot: "DEMO-ST-001",
                quantity: 1,
                unit_price_cents: 4899,
            },
        ]);

        await query("DELETE FROM account_addresses WHERE id=$1", [addressId]);
        const snapshot = await query(
            "SELECT shipping_snapshot->>'line1' AS street FROM sandbox_order_details WHERE order_id=$1",
            [receipt.orderId],
        );

        assert.deepEqual(snapshot.rows, [{ street: "100 Test Street" }]);
        const replay = await createSandboxOrder(
            admin,
            { ...command, items: [...command.items].reverse() },
            database,
        );
        assert.deepEqual(replay, { ...receipt, replayed: true });
        await assert.rejects(
            () =>
                createSandboxOrder(
                    admin,
                    { ...command, addressId: otherAddressId },
                    database,
                ),
            SandboxOrderConflict,
        );
        assert.deepEqual(await counts(), {
            orders: 1,
            snapshots: 1,
            items: 3,
            jobs: 2,
        });
        const otherReceipt = await createSandboxOrder(
            otherAdmin,
            { ...command, addressId: otherAddressId },
            database,
        );
        assert.notEqual(otherReceipt.orderId, receipt.orderId);
        await context.test(
            "workspace searches sandbox orders and scopes detail to platform administrators",
            async () => {
                const fulfillment = session(ownerId, "fulfillment");
                await assert.rejects(
                    () => listSandboxOrders(fulfillment, "", 1, database),
                    AccessDenied,
                );
                await assert.rejects(
                    () =>
                        getSandboxOrder(fulfillment, receipt.orderId, database),
                    AccessDenied,
                );
                const all = await listSandboxOrders(admin, "", 1, database);
                assert.equal(all.orders.length, 2);
                const sku = await listSandboxOrders(
                    admin,
                    " demo-st-001 ",
                    1,
                    database,
                );
                assert.equal(sku.orders.length, 2);
                const id = await listSandboxOrders(
                    admin,
                    receipt.orderId.toUpperCase(),
                    1,
                    database,
                );
                assert.deepEqual(
                    id.orders.map((order) => order.id),
                    [receipt.orderId],
                );
                assert.deepEqual(
                    (await listSandboxOrders(admin, "%", 1, database)).orders,
                    [],
                );
                assert.deepEqual(
                    (await listSandboxOrders(admin, "", 2, database)).orders,
                    [],
                );

                const legacy = (
                    await pg.query<{ id: string }>(
                        "SELECT id FROM orders WHERE idempotency_key = 'legacy'",
                    )
                ).rows[0];
                assert.equal(
                    await getSandboxOrder(admin, legacy.id, database),
                    null,
                );
                assert.equal(
                    await getSandboxOrder(admin, "invalid", database),
                    null,
                );
                const detail = await getSandboxOrder(
                    admin,
                    receipt.orderId,
                    database,
                );
                assert.equal(detail?.lines.length, 3);
                assert.equal(
                    Object.hasOwn(detail!, "shipping_snapshot"),
                    false,
                );
                assert.deepEqual(
                    detail?.jobs.map(({ supplier, status, events }) => [
                        supplier,
                        status,
                        events.length,
                    ]),
                    [
                        ["Grainger", "queued", 0],
                        ["Staples", "queued", 0],
                    ],
                );
                assert.deepEqual(nextSandboxFulfillmentStatuses("queued"), [
                    "acknowledged",
                    "rejected",
                ]);
            },
        );

        await context.test(
            "queued suppliers advance independently and duplicate events preserve their original receipt",
            async () => {
                const acknowledge = {
                    orderId: receipt.orderId,
                    supplier: "Grainger",
                    eventId: randomUUID(),
                    status: "acknowledged",
                };
                const ship = {
                    ...acknowledge,
                    eventId: randomUUID(),
                    status: "shipped",
                    carrier: "Demo Carrier",
                    trackingNumber: "DEMO-001",
                };
                const deliver = {
                    ...acknowledge,
                    eventId: randomUUID(),
                    status: "delivered",
                };
                const reject = {
                    ...acknowledge,
                    supplier: "Staples",
                    eventId: randomUUID(),
                    status: "rejected",
                    reason: "Demo inventory unavailable",
                };
                const record = (input: unknown) =>
                    recordSandboxFulfillment(admin, input, database);
                await assert.rejects(
                    () =>
                        recordSandboxFulfillment(
                            session(ownerId, "fulfillment"),
                            acknowledge,
                            database,
                        ),
                    AccessDenied,
                );
                const legacy = (
                    await pg.query<{ id: string }>(
                        "SELECT id FROM orders WHERE idempotency_key = 'legacy'",
                    )
                ).rows[0];
                await assert.rejects(
                    () => record({ ...acknowledge, orderId: legacy.id }),
                    SandboxFulfillmentNotFound,
                );
                await assert.rejects(
                    () => record({ ...reject, reason: "Demo\0inventory" }),
                    ZodError,
                );
                await assert.rejects(() => record(ship), SandboxOrderConflict);
                const first = await record(acknowledge);

                assert.equal(first.currentStatus, "acknowledged");
                assert.equal(first.replayed, false);
                assert.equal((await record(reject)).reason, reject.reason);

                await assert.rejects(
                    () => record({ ...ship, supplier: "Staples" }),
                    SandboxOrderConflict,
                );
                await assert.rejects(
                    () => record(deliver),
                    SandboxOrderConflict,
                );
                await assert.rejects(
                    () => record({ ...ship, eventId: acknowledge.eventId }),
                    SandboxOrderConflict,
                );

                assert.equal((await record(ship)).trackingNumber, "DEMO-001");
                const delivered = await record(deliver);
                assert.equal(delivered.currentStatus, "delivered");
                assert.equal(delivered.carrier, "Demo Carrier");
                assert.equal(delivered.trackingNumber, "DEMO-001");
                const workspace = await getSandboxOrder(
                    admin,
                    receipt.orderId,
                    database,
                );
                assert.deepEqual(
                    workspace?.jobs.map((job) => job.status),
                    ["delivered", "rejected"],
                );
                assert.deepEqual(
                    workspace?.jobs[0].events.map((event) => event.status),
                    ["delivered", "shipped", "acknowledged"],
                );
                assert.equal(workspace?.jobs[0].events[0].actor, "Fixture");
                assert.equal(
                    workspace?.jobs[0].events[0].tracking_number,
                    "DEMO-001",
                );
                assert.deepEqual(
                    nextSandboxFulfillmentStatuses("delivered"),
                    [],
                );
                assert.deepEqual(await record(acknowledge), {
                    ...first,
                    currentStatus: "delivered",
                    replayed: true,
                });

                await assert.rejects(
                    () => record({ ...ship, trackingNumber: "DEMO-002" }),
                    SandboxOrderConflict,
                );
                await assert.rejects(
                    () => record({ ...deliver, eventId: randomUUID() }),
                    SandboxOrderConflict,
                );

                assert.deepEqual(
                    (
                        await query(
                            "SELECT supplier,status,actor_id FROM sandbox_fulfillment_events WHERE order_id=$1 ORDER BY sequence",
                            [receipt.orderId],
                        )
                    ).rows,
                    [
                        {
                            supplier: "Grainger",
                            status: "acknowledged",
                            actor_id: ownerId,
                        },
                        {
                            supplier: "Staples",
                            status: "rejected",
                            actor_id: ownerId,
                        },
                        {
                            supplier: "Grainger",
                            status: "shipped",
                            actor_id: ownerId,
                        },
                        {
                            supplier: "Grainger",
                            status: "delivered",
                            actor_id: ownerId,
                        },
                    ],
                );
            },
        );

        await context.test(
            "split packages cannot exceed supplier quantities and track delivery independently",
            async () => {
                const { orderId } = otherReceipt;
                const order = await getSandboxOrder(admin, orderId, database);
                const glasses = order?.lines.find(
                    ({ sku_snapshot }) => sku_snapshot === "DEMO-GR-001",
                );
                const gloves = order?.lines.find(
                    ({ sku_snapshot }) => sku_snapshot === "DEMO-GR-003",
                );
                const paper = order?.lines.find(
                    ({ supplier }) => supplier === "Staples",
                );
                assert.ok(glasses && gloves && paper);
                const box = {
                    status: "package-shipped",
                    orderId,
                    supplier: "Grainger",
                    packageId: randomUUID(),
                    carrier: "Test Carrier",
                    trackingNumber: "BOX-1",
                    items: [{ orderItemId: glasses.id, quantity: 1 }],
                };
                const record = (input: unknown) =>
                    recordSandboxPackage(admin, input, database);
                await assert.rejects(
                    () =>
                        recordSandboxPackage(
                            session(ownerId, "customer"),
                            box,
                            database,
                        ),
                    AccessDenied,
                );
                await assert.rejects(() => record(box), SandboxOrderConflict);
                await recordSandboxFulfillment(
                    admin,
                    {
                        status: "acknowledged",
                        eventId: randomUUID(),
                        orderId,
                        supplier: box.supplier,
                    },
                    database,
                );
                await assert.rejects(
                    () =>
                        record({
                            ...box,
                            items: [{ orderItemId: paper.id, quantity: 1 }],
                        }),
                    SandboxOrderConflict,
                );
                assert.equal((await record(box)).replayed, false);
                assert.equal((await record(box)).replayed, true);
                await assert.rejects(
                    () => record({ ...box, trackingNumber: "OTHER" }),
                    SandboxOrderConflict,
                );
                await assert.rejects(
                    () =>
                        record({
                            ...box,
                            packageId: randomUUID(),
                            trackingNumber: "box-1",
                        }),
                    SandboxOrderConflict,
                );
                await assert.rejects(
                    () =>
                        record({
                            ...box,
                            packageId: randomUUID(),
                            trackingNumber: "OVER",
                            items: [{ orderItemId: glasses.id, quantity: 2 }],
                        }),
                    SandboxOrderConflict,
                );
                await assert.rejects(
                    () =>
                        recordSandboxFulfillment(
                            admin,
                            {
                                status: "shipped",
                                eventId: randomUUID(),
                                orderId,
                                supplier: box.supplier,
                                carrier: box.carrier,
                                trackingNumber: "LEGACY",
                            },
                            database,
                        ),
                    SandboxOrderConflict,
                );

                const read = () =>
                    getAccountOrder(
                        session(otherId, "customer"),
                        orderId,
                        database,
                    );
                assert.equal(
                    packageProgress((await read())!.packages, 3),
                    "Partially shipped",
                );
                const second = {
                    ...box,
                    packageId: randomUUID(),
                    trackingNumber: "BOX-2",
                    items: [
                        ...box.items,
                        { orderItemId: gloves.id, quantity: 1 },
                    ],
                };
                await record(second);
                assert.equal(
                    packageProgress((await read())!.packages, 3),
                    "Shipped",
                );
                const deliver = {
                    status: "package-delivered",
                    orderId,
                    supplier: box.supplier,
                    packageId: box.packageId,
                };
                assert.equal((await record(deliver)).replayed, false);
                assert.equal((await record(deliver)).replayed, true);
                assert.equal(
                    packageProgress((await read())!.packages, 3),
                    "Partially delivered",
                );
                assert.equal((await record(box)).status, "delivered");
                await record({ ...deliver, packageId: second.packageId });
                const detail = (await read())!;
                assert.equal(packageProgress(detail.packages, 3), "Delivered");
                assert.deepEqual(
                    detail.packages
                        .map(({ tracking_number }) => tracking_number)
                        .sort(),
                    ["BOX-1", "BOX-2"],
                );
                assert.equal(
                    await getAccountOrder(admin, orderId, database),
                    null,
                );
            },
        );

        await query("UPDATE app_users SET disabled_at=now() WHERE id=$1", [
            ownerId,
        ]);
        await assert.rejects(
            () => listSandboxOrders(admin, "", 1, database),
            AccessDenied,
        );
        await assert.rejects(
            () => createSandboxOrder(admin, command, database),
            AccessDenied,
        );
        await assert.rejects(
            () =>
                recordSandboxFulfillment(
                    admin,
                    {
                        orderId: otherReceipt.orderId,
                        supplier: "Grainger",
                        eventId: randomUUID(),
                        status: "acknowledged",
                    },
                    database,
                ),
            AccessDenied,
        );
    } finally {
        await pg.close();
    }
});
