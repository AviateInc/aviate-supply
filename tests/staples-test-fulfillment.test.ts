import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { getAccountOrder } from "../lib/account-orders";
import type { AccountSession, AuthDatabase } from "../lib/auth/session";
import { packageProgress } from "../lib/sandbox-packages";
import {
    getStaplesAttempt,
    listStaplesAttempts,
    staplesReviewReasons,
    staplesStalledMinutes,
} from "../lib/staples-reconciliation";
import {
    receiveStaplesTestOrderConfirmation,
    receiveStaplesTestShipNotice,
    sendStaplesTestPurchaseOrder,
} from "../lib/staples-test-fulfillment";
import {
    processNextStaplesTestDispatch,
    stageStaplesTestDispatch,
} from "../lib/staples-test-outbox";
import { createTestPostgres } from "./support/postgres";

const aviate = { domain: "NetworkID", identity: "aviate-fixture" };
const supplier = { domain: "NetworkID", identity: "staples-fixture" };
const outgoing = {
    from: aviate,
    to: supplier,
    sender: aviate,
    secret: "mock-po-secret",
};
const incoming = {
    credentials: {
        from: supplier,
        to: aviate,
        sender: supplier,
        secret: "mock-asn-secret",
    },
    localShipmentOffset: "-08:00",
};
const address = {
    recipient: "Example & Co.",
    line1: "100 Test Street",
    city: "Seattle",
    region: "WA",
    postalCode: "98101",
    country: "US",
};

function notice(orderId: string, id: string, quantity: number) {
    return `<?xml version="1.0"?>
    <cXML payloadID="mock-asn-${id}">
      <Header>
        <From><Credential domain="NetworkID"><Identity>staples-fixture</Identity></Credential></From>
        <To><Credential domain="NetworkID"><Identity>aviate-fixture</Identity></Credential></To>
        <Sender><Credential domain="NetworkID"><Identity>staples-fixture</Identity><SharedSecret>mock-asn-secret</SharedSecret></Credential></Sender>
      </Header>
      <Request>
        <ShipNoticeRequest>
          <ShipNoticeHeader shipmentID="${id}" shipmentDate="2026-12-18T09:05:00"/>
          <ShipControl><CarrierIdentifier domain="companyName">Example Carrier</CarrierIdentifier><ShipmentIdentifier>TRACK-${id}</ShipmentIdentifier></ShipControl>
          <ShipNoticePortion>
            <OrderReference orderID="${orderId}"/>
            <ShipNoticeItem quantity="${quantity}" lineNumber="1">
              <ItemID><SupplierPartID>MOCK-ST-1</SupplierPartID></ItemID>
              <ShipNoticeItemDetail><UnitOfMeasure>CT</UnitOfMeasure></ShipNoticeItemDetail>
            </ShipNoticeItem>
          </ShipNoticePortion>
        </ShipNoticeRequest>
      </Request>
    </cXML>`;
}

function confirmation(orderId: string, poPayloadId: string) {
    return `<?xml version="1.0"?>
    <!DOCTYPE cXML SYSTEM "http://xml.cXML.org/schemas/cXML/1.2.008/Fulfill.dtd">
    <cXML payloadID="mock-confirm-payload">
      <Header>
        <From><Credential domain="NetworkID"><Identity>staples-fixture</Identity></Credential></From>
        <To><Credential domain="NetworkID"><Identity>aviate-fixture</Identity></Credential></To>
        <Sender><Credential domain="NetworkID"><Identity>staples-fixture</Identity><SharedSecret>mock-confirm-secret</SharedSecret></Credential></Sender>
      </Header>
      <Request>
        <ConfirmationRequest>
          <ConfirmationHeader confirmID="C1" operation="new" type="accept" noticeDate="2026-12-18T09:00:00-08:00"/>
          <OrderReference orderID="${orderId}">
            <DocumentReference payloadID="${poPayloadId}"/>
          </OrderReference>
          <ConfirmationItem quantity="0000004" lineNumber="00001">
            <UnitOfMeasure>CT</UnitOfMeasure>
            <ConfirmationStatus quantity="0000002" type="accept"
              shipmentDate="2026-12-19T09:00:00-08:00"
              deliveryDate="2026-12-21T09:00:00-08:00"/>
          </ConfirmationItem>
        </ConfirmationRequest>
      </Request>
    </cXML>`;
}

test("Staples test PO, order confirmation and split ASNs are reconciled once and shipments are scoped to the owner", async (context) => {
    const pg = createTestPostgres();
    const query = pg.query.bind(pg);
    let fault: { statement: string; beforeWrite?: boolean } | undefined;
    const queryWithFault = async (statement: string, values?: unknown[]) => {
        if (!fault || !statement.startsWith(fault.statement))
            return query(statement, values);
        const { beforeWrite } = fault;
        fault = undefined;
        if (!beforeWrite) await query(statement, values);
        throw new Error("Injected Staples persistence failure");
    };
    const database = {
        query: queryWithFault,
        connect: async () => ({ query: queryWithFault, release() {} }),
    } as unknown as AuthDatabase;
    try {
        const dir = new URL("../db/", import.meta.url);
        const migrations = (await readdir(dir))
            .filter((file) => file.endsWith(".sql"))
            .sort();
        for (const file of migrations)
            await pg.exec(await readFile(new URL(file, dir), "utf8"));

        const session = (id: string, roles: string[]): AccountSession => ({
            user: {
                id,
                email: "fixture@example.invalid",
                name: "Test",
                emailVerified: true,
            },
            roles,
            organizations: [],
        });
        const admin = session(randomUUID(), ["platform-admin"]);
        const owner = session(randomUUID(), []);
        for (const { user } of [admin, owner])
            await query(
                "INSERT INTO app_users(id,issuer,subject,email,display_name,email_verified) VALUES($1::uuid,'fixture',$1::uuid::text,$2,'Test',true)",
                [user.id, user.email],
            );
        const createOrder = async () => {
            const id = randomUUID();
            await query(
                "INSERT INTO orders(id,idempotency_key,status,subtotal_cents,is_sandbox) VALUES($1,$2,'fulfillment_pending',4100,true)",
                [id, id],
            );
            await query(
                "INSERT INTO sandbox_order_details(order_id,user_id,request_id,request_hash,shipping_snapshot,billing_snapshot) VALUES($1,$2,$1,'fixture',$3,$3)",
                [id, owner.user.id, JSON.stringify(address)],
            );
            await query(
                "INSERT INTO sandbox_fulfillment_jobs(order_id,supplier) VALUES($1,'Staples')",
                [id],
            );
            await query(
                `INSERT INTO order_items(order_id,supplier,sku_snapshot,description_snapshot,uom_snapshot,quantity,unit_price_cents)
                 VALUES($1,'Staples','MOCK-ST-1','Paper','carton',4,1000),
                       ($1,'Grainger','MOCK-GR-1','Other supplier','each',1,100)`,
                [id],
            );
            return id;
        };
        const orderId = await createOrder();
        let transmissions = 0;
        let submittedXml = "";
        const options = {
            credentials: outgoing,
            units: new Map([["carton", "CT"]]),
            classifications: new Map([["MOCK-ST-1", "14111507"]]),
            transport: async (xml: string) => {
                transmissions++;
                submittedXml = xml;
                const inFlight = await send();
                assert.equal(inFlight.status, "sending");
                assert.equal(inFlight.replayed, true);
                return {
                    ok: true,
                    xml: '<cXML><Response><Status code="200" text="OK"/></Response></cXML>',
                };
            },
        };
        const send = (
            id = orderId,
        ): ReturnType<typeof sendStaplesTestPurchaseOrder> =>
            sendStaplesTestPurchaseOrder(admin, id, options, database);
        const receive = (xml: string) =>
            receiveStaplesTestShipNotice(xml, incoming, database);
        const confirm = (xml: string) =>
            receiveStaplesTestOrderConfirmation(
                xml,
                { ...incoming.credentials, secret: "mock-confirm-secret" },
                database,
            );
        await assert.rejects(
            () =>
                sendStaplesTestPurchaseOrder(owner, orderId, options, database),
            /Access denied/,
        );
        await assert.rejects(
            () => receive(notice(orderId, "P1", 2)),
            /No eligible/,
        );
        await context.test(
            "a failed PO claim rolls back before transport",
            async () => {
                fault = {
                    statement: "INSERT INTO staples_test_purchase_orders",
                };
                await assert.rejects(
                    () => send(),
                    /Injected Staples persistence failure/,
                );
                assert.equal(transmissions, 0);
                assert.equal(
                    await getStaplesAttempt(admin, orderId, database),
                    null,
                );
            },
        );
        const sent = await send();
        assert.equal(sent.status, "received");
        assert.equal(sent.replayed, false);
        assert.match(submittedXml, /deploymentMode="test"/);
        assert.ok(submittedXml.includes(`orderID="${orderId}"`));
        assert.match(
            submittedXml,
            /<Total><Money currency="USD">40\.00<\/Money><\/Total>/,
        );
        assert.match(
            submittedXml,
            /<ShipTo>.*Example &amp; Co\..*<\/ShipTo><BillTo>/,
        );
        assert.match(
            submittedXml,
            /<ItemOut quantity="4" lineNumber="1">.*MOCK-ST-1.*<UnitOfMeasure>CT<\/UnitOfMeasure>/,
        );
        assert.doesNotMatch(submittedXml, /MOCK-GR-1|<PCard/);
        assert.match(
            submittedXml,
            /<Classification domain="UNSPSC">14111507<\/Classification>/,
        );
        assert.deepEqual(await send(), { ...sent, replayed: true });
        assert.equal(transmissions, 1);

        const accepted = confirmation(orderId, sent.payloadId);
        await assert.rejects(
            () => confirm(confirmation(orderId, randomUUID())),
            /No matching/,
        );
        await assert.rejects(
            () => confirm(confirmation(randomUUID(), sent.payloadId)),
            /No matching/,
        );
        await assert.rejects(
            () =>
                confirm(accepted.replace("mock-confirm-secret", "bad-secret")),
            /credentials/,
        );
        await assert.rejects(
            () =>
                confirm(
                    accepted.replace(
                        'lineNumber="00001"',
                        'lineNumber="00002"',
                    ),
                ),
            /line does not match/,
        );
        await assert.rejects(
            () =>
                confirm(
                    accepted.replace(
                        'quantity="0000002"',
                        'quantity="0000005"',
                    ),
                ),
            /exceeds/,
        );
        await assert.rejects(
            () =>
                confirm(
                    accepted.replace('operation="new"', 'operation="update"'),
                ),
            /Unsupported/,
        );
        await assert.rejects(
            () => confirm(accepted.replace("1.2.008", "1.2.999")),
            /Invalid Staples test XML/,
        );
        await context.test(
            "a failed confirmation rolls back its header and lines",
            async () => {
                fault = {
                    statement: "INSERT INTO staples_test_confirmation_items",
                };
                await assert.rejects(
                    () => confirm(accepted),
                    /Injected Staples persistence failure/,
                );
                assert.deepEqual(
                    (await getStaplesAttempt(admin, orderId, database))
                        ?.confirmations,
                    [],
                );
                assert.equal(
                    (
                        await query(
                            "SELECT confirmation_id FROM staples_test_confirmation_items",
                        )
                    ).rows.length,
                    0,
                );
            },
        );
        const confirmed = await confirm(accepted);
        assert.equal(confirmed.replayed, false);
        assert.deepEqual(await confirm(accepted), {
            ...confirmed,
            replayed: true,
        });
        await assert.rejects(
            () =>
                confirm(
                    accepted.replace(
                        'quantity="0000002"',
                        'quantity="0000003"',
                    ),
                ),
            /Conflicting/,
        );
        await assert.rejects(
            () => confirm(accepted.replace('confirmID="C1"', 'confirmID="C2"')),
            /Conflicting/,
        );
        await assert.rejects(
            () =>
                confirm(
                    accepted.replace("mock-confirm-payload", "new-payload"),
                ),
            /Conflicting/,
        );
        await assert.rejects(
            () =>
                confirm(
                    accepted
                        .replace("mock-confirm-payload", "new-payload")
                        .replace('confirmID="C1"', 'confirmID="C2"'),
                ),
            /already confirmed/,
        );
        const records = await query<{
            confirmed_quantity: number;
            estimated_ship_at: Date;
            estimated_delivery_at: Date;
            notice_at: Date;
        }>(`SELECT i.confirmed_quantity,i.estimated_ship_at,i.estimated_delivery_at,c.notice_at
            FROM staples_test_confirmation_items i JOIN staples_test_confirmations c ON c.id=i.confirmation_id`);
        assert.deepEqual(records.rows, [
            {
                confirmed_quantity: 2,
                estimated_ship_at: new Date("2026-12-19T17:00:00.000Z"),
                estimated_delivery_at: new Date("2026-12-21T17:00:00.000Z"),
                notice_at: new Date("2026-12-18T17:00:00.000Z"),
            },
        ]);
        assert.equal(
            (await query("SELECT id FROM staples_test_confirmations")).rows
                .length,
            1,
        );
        assert.deepEqual(
            (await getAccountOrder(owner, orderId, database))
                ?.staplesTestPackages,
            [],
        );
        assert.deepEqual(await send(), { ...sent, replayed: true });

        const first = notice(orderId, "P1", 2);
        await assert.rejects(
            () => receive(first.replace("mock-asn-secret", "bad-secret")),
            /credentials/,
        );
        await assert.rejects(
            () =>
                receiveStaplesTestShipNotice(
                    first,
                    { credentials: incoming.credentials },
                    database,
                ),
            /configured UTC offset/,
        );
        await assert.rejects(
            () => receive(first.replace('lineNumber="1"', 'lineNumber="2"')),
            /line does not match/,
        );
        await assert.rejects(
            () =>
                receive(
                    first.replace(
                        "Request>",
                        'Request deploymentMode="production">',
                    ),
                ),
            /Unsupported/,
        );
        await context.test(
            "a failed ASN rolls back its package and quantities",
            async () => {
                fault = {
                    statement: "INSERT INTO staples_test_shipment_items",
                };
                await assert.rejects(
                    () => receive(first),
                    /Injected Staples persistence failure/,
                );
                assert.deepEqual(
                    (await getStaplesAttempt(admin, orderId, database))
                        ?.shipments,
                    [],
                );
                assert.deepEqual(
                    (await getAccountOrder(owner, orderId, database))
                        ?.staplesTestPackages,
                    [],
                );
                assert.equal(
                    (
                        await query(
                            "SELECT shipment_id FROM staples_test_shipment_items",
                        )
                    ).rows.length,
                    0,
                );
            },
        );
        const shipment = await receive(first);
        assert.equal(shipment.replayed, false);
        const balanced = await getStaplesAttempt(admin, orderId, database);
        assert.ok(balanced);
        assert.deepEqual(staplesReviewReasons(balanced), []);
        assert.deepEqual(await receive(first), { ...shipment, replayed: true });
        await assert.rejects(
            () => receive(notice(orderId, "P1", 1)),
            /Conflicting/,
        );
        await assert.rejects(
            () => receive(notice(orderId, "P2", 3)),
            /exceeds/,
        );

        const partial =
            (await getAccountOrder(owner, orderId, database))
                ?.staplesTestPackages ?? [];
        assert.equal(partial.length, 1);
        assert.equal(partial[0].tracking_number, "TRACK-P1");
        assert.equal(
            new Date(partial[0].shipped_at).toISOString(),
            "2026-12-18T17:05:00.000Z",
        );
        assert.equal(packageProgress(partial, 4), "Partially shipped");
        await receive(notice(orderId, "P2", 2));
        const shipped =
            (await getAccountOrder(owner, orderId, database))
                ?.staplesTestPackages ?? [];
        assert.deepEqual(
            shipped.map((parcel) => parcel.items[0].quantity),
            [2, 2],
        );
        assert.equal(packageProgress(shipped, 4), "Shipped");
        assert.equal(await getAccountOrder(admin, orderId, database), null);

        const uncertainId = await createOrder();
        const uncertain = await sendStaplesTestPurchaseOrder(
            admin,
            uncertainId,
            {
                ...options,
                transport: async () => {
                    throw new Error("Mock response lost");
                },
            },
            database,
        );
        assert.equal(uncertain.status, "needs_review");
        await assert.rejects(
            () => confirm(confirmation(uncertainId, uncertain.payloadId)),
            /No matching/,
        );
        assert.deepEqual(await send(uncertainId), {
            ...uncertain,
            replayed: true,
        });
        assert.equal(transmissions, 1);

        await assert.rejects(
            () => getStaplesAttempt(owner, orderId, database),
            /Access denied/,
        );
        await assert.rejects(
            () =>
                listStaplesAttempts(
                    session(admin.user.id, ["fulfillment"]),
                    { requestedPage: 1, reviewOnly: false, search: "" },
                    database,
                ),
            /Access denied/,
        );
        assert.equal(
            await getStaplesAttempt(admin, "bad-reference", database),
            null,
        );
        const detail = await getStaplesAttempt(admin, orderId, database);
        assert.ok(detail);
        assert.equal(detail.payloadId, sent.payloadId);
        assert.deepEqual(detail.lines, [
            {
                number: 1,
                sku: "MOCK-ST-1",
                uom: "CT",
                ordered: 4,
                confirmed: 2,
                shipped: 4,
            },
        ]);
        assert.equal(detail.confirmations[0].reference, "C1");
        assert.equal(detail.confirmations[0].payloadId, "mock-confirm-payload");
        assert.equal(detail.confirmations[0].items[0].line, 1);
        assert.equal(
            Date.parse(detail.confirmations[0].items[0].estimatedDeliveryAt!),
            Date.parse("2026-12-21T17:00:00Z"),
        );
        assert.deepEqual(
            detail.shipments.map((parcel) => [
                parcel.payloadId,
                parcel.tracking,
                parcel.items,
            ]),
            [
                ["mock-asn-P1", "TRACK-P1", [{ line: 1, quantity: 2 }]],
                ["mock-asn-P2", "TRACK-P2", [{ line: 1, quantity: 2 }]],
            ],
        );
        assert.deepEqual(staplesReviewReasons(detail), [
            "Shipped quantity exceeds recorded confirmation",
        ]);
        assert.doesNotMatch(
            JSON.stringify(detail),
            /Example & Co|mock-po-secret|mock-confirm-secret|mock-asn-secret|unitCents|document_hash|notice_hash/,
        );
        assert.deepEqual(
            staplesReviewReasons(
                (await getStaplesAttempt(admin, uncertainId, database))!,
            ),
            ["PO response needs reconciliation"],
        );
        const staleId = await createOrder();
        await context.test(
            "a lost receipt write never resends a PO already handed to transport",
            async () => {
                let deliveredXml = "";
                fault = {
                    statement: "UPDATE staples_test_purchase_orders",
                    beforeWrite: true,
                };
                await assert.rejects(
                    () =>
                        sendStaplesTestPurchaseOrder(
                            admin,
                            staleId,
                            {
                                ...options,
                                transport: async (xml) => {
                                    deliveredXml = xml;
                                    return {
                                        ok: true,
                                        xml: '<cXML><Response><Status code="200" text="OK"/></Response></cXML>',
                                    };
                                },
                            },
                            database,
                        ),
                    /Injected Staples persistence failure/,
                );
                const saved = await getStaplesAttempt(admin, staleId, database);
                assert.ok(saved);
                assert.ok(
                    deliveredXml.includes(`payloadID="${saved.payloadId}"`),
                );
                assert.equal(saved.status, "sending");
                assert.deepEqual(await send(staleId), {
                    status: "sending",
                    payloadId: saved.payloadId,
                    replayed: true,
                });
                assert.equal(transmissions, 1);
                await assert.rejects(
                    () => confirm(confirmation(staleId, saved.payloadId)),
                    /No matching/,
                );
            },
        );
        const freshId = await createOrder();
        await query(
            "UPDATE staples_test_purchase_orders SET submitted_at=now()-make_interval(mins=>$2) WHERE order_id=$1",
            [staleId, staplesStalledMinutes + 1],
        );
        await query(
            "INSERT INTO staples_test_purchase_orders(order_id,payload_id,status,lines) VALUES ($1,$2,'sending','[]')",
            [freshId, randomUUID()],
        );
        const list = (search = "", reviewOnly = false) =>
            listStaplesAttempts(
                admin,
                { requestedPage: 1, search, reviewOnly },
                database,
            );
        assert.deepEqual(
            (await list("", true)).attempts.map((po) => po.orderId).sort(),
            [orderId, staleId, uncertainId].sort(),
        );
        assert.equal((await list("TRACK-P2")).attempts[0].orderId, orderId);
        assert.equal(
            (await list("mock-confirm-payload")).attempts[0].orderId,
            orderId,
        );
        assert.equal((await list(sent.payloadId)).attempts[0].orderId, orderId);
        assert.equal((await list(freshId)).attempts[0].stalled, false);
        assert.equal((await list(staleId)).attempts[0].stalled, true);
        await query("UPDATE orders SET is_sandbox=false WHERE id=$1", [
            freshId,
        ]);
        assert.equal((await list(freshId)).attempts.length, 0);
        assert.equal(await getStaplesAttempt(admin, freshId, database), null);

        let dispatches = 0;
        const workerOptions = {
            ...options,
            transport: async () => {
                dispatches++;
                assert.equal(
                    await processNextStaplesTestDispatch(
                        admin,
                        workerOptions,
                        database,
                    ),
                    null,
                );
                return {
                    ok: true,
                    xml: '<cXML><Response><Status code="200" text="OK"/></Response></cXML>',
                };
            },
        };
        const stage = (id: string) =>
            stageStaplesTestDispatch(admin, id, database);
        const processNext = () =>
            processNextStaplesTestDispatch(admin, workerOptions, database);

        await context.test(
            "outbox staging deduplicates and a leased job stays exclusive",
            async () => {
                const id = await createOrder();
                await assert.rejects(
                    () => stageStaplesTestDispatch(owner, id, database),
                    /Access denied/,
                );
                await stage(id);
                await stage(id);
                assert.deepEqual(await processNext(), {
                    orderId: id,
                    status: "sent",
                    attempts: 1,
                    lastFailure: null,
                });
                assert.equal(await processNext(), null);
                assert.equal(dispatches, 1);
            },
        );

        await context.test(
            "an expired claim can be recovered before the PO is written",
            async () => {
                const id = await createOrder();
                const expiredToken = randomUUID();
                await stage(id);
                await query(
                    `UPDATE staples_test_dispatch_jobs SET status='running',attempts=1,lease_token=$2,
                    lease_until=now()-interval '1 second' WHERE order_id=$1`,
                    [id, expiredToken],
                );
                await assert.rejects(
                    () =>
                        sendStaplesTestPurchaseOrder(
                            admin,
                            id,
                            workerOptions,
                            database,
                            expiredToken,
                        ),
                    /lease expired/,
                );
                assert.deepEqual(await processNext(), {
                    orderId: id,
                    status: "sent",
                    attempts: 2,
                    lastFailure: null,
                });
                assert.equal(dispatches, 2);
            },
        );

        await context.test(
            "pre-dispatch failures back off and stop after the attempt limit",
            async () => {
                const id = await createOrder();
                await stage(id);
                const run = () =>
                    processNextStaplesTestDispatch(
                        admin,
                        { ...workerOptions, classifications: new Map() },
                        database,
                    );
                for (const attempts of [1, 2, 3]) {
                    assert.deepEqual(await run(), {
                        orderId: id,
                        attempts,
                        status: attempts === 3 ? "dead_letter" : "pending",
                        lastFailure: "pre_dispatch_failure",
                    });
                    assert.equal(await processNext(), null);
                    await query(
                        "UPDATE staples_test_dispatch_jobs SET available_at=now() WHERE order_id=$1",
                        [id],
                    );
                }
                assert.equal(await processNext(), null);
                assert.equal(
                    await getStaplesAttempt(admin, id, database),
                    null,
                );
                assert.equal(dispatches, 2);
            },
        );

        await context.test(
            "an uncertain send stays in review, then reconciles a saved receipt without another transport call",
            async () => {
                const id = await createOrder();
                await stage(id);
                fault = {
                    statement: "UPDATE staples_test_purchase_orders",
                    beforeWrite: true,
                };
                assert.deepEqual(await processNext(), {
                    orderId: id,
                    status: "needs_review",
                    attempts: 1,
                    lastFailure: "po_outcome_unknown",
                });
                assert.equal(await processNext(), null);
                assert.equal(dispatches, 3);
                const unresolved = await getStaplesAttempt(admin, id, database);
                assert.equal(unresolved?.status, "sending");
                await query(
                    "UPDATE staples_test_purchase_orders SET status='received' WHERE order_id=$1",
                    [id],
                );
                assert.deepEqual(await processNext(), {
                    orderId: id,
                    status: "sent",
                    attempts: 2,
                    lastFailure: null,
                });
                assert.equal(
                    (await getStaplesAttempt(admin, id, database))?.payloadId,
                    unresolved?.payloadId,
                );
                assert.equal(dispatches, 3);
            },
        );

        await query("UPDATE app_users SET disabled_at=now() WHERE id=$1", [
            admin.user.id,
        ]);
        await assert.rejects(() => list(), /Access denied/);
        await assert.rejects(() => processNext(), /Access denied/);
    } finally {
        await pg.close();
    }
});
