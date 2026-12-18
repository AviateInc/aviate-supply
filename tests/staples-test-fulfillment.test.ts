import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { getAccountOrder } from "../lib/account-orders";
import type { AccountSession, AuthDatabase } from "../lib/auth/session";
import { packageProgress } from "../lib/sandbox-packages";
import {
    receiveStaplesTestShipNotice,
    sendStaplesTestPurchaseOrder,
} from "../lib/staples-test-fulfillment";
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

test("Staples test PO and split ASNs are reconciled once and shown only to the order owner", async () => {
    const pg = createTestPostgres();
    const query = pg.query.bind(pg);
    const database = {
        query,
        connect: async () => ({ query, release() {} }),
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
        await assert.rejects(
            () =>
                sendStaplesTestPurchaseOrder(owner, orderId, options, database),
            /Access denied/,
        );
        await assert.rejects(
            () => receive(notice(orderId, "P1", 2)),
            /No eligible/,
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
        const shipment = await receive(first);
        assert.equal(shipment.replayed, false);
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
        assert.deepEqual(await send(uncertainId), {
            ...uncertain,
            replayed: true,
        });
        assert.equal(transmissions, 1);
    } finally {
        await pg.close();
    }
});
