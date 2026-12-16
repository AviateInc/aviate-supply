import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { createTestPostgres } from "./support/postgres";
import { type AccountSession, type AuthDatabase } from "../lib/auth/session";
import { AccessDenied } from "../lib/auth/permissions";
import {
    changeOrganizationPurchasing,
    organizationPurchasing,
} from "../lib/organization-purchasing";
import { organizationOrderApproval } from "../lib/organization-order-approval";
import { organizationSpend, spendCsv } from "../lib/organization-spend";

test("organization purchasing enforces tenant scope, cart snapshots, limits and designated approvals", async () => {
    const pg = createTestPostgres();
    const query = pg.query.bind(pg);
    const database = {
        query,
        connect: async () => ({ query, release() {} }),
    } as unknown as AuthDatabase;
    const [organization, foreign, buyer, admin, approver, alternate, outsider] =
        Array.from({ length: 7 }, randomUUID);
    const session = (id: string): AccountSession => ({
        user: {
            id,
            name: "Fixture",
            email: "purchasing@example.test",
            emailVerified: true,
        },
        roles: ["customer"],
        organizations: [],
    });
    const mode = process.env.CATALOG_MODE;
    process.env.CATALOG_MODE = "demo";
    const read = (id: string, request?: string) =>
        organizationPurchasing(session(id), organization, request, 1, database);
    const change = (id: string, input: unknown) =>
        changeOrganizationPurchasing(
            session(id),
            organization,
            input,
            database,
        );
    try {
        const dir = new URL("../db/", import.meta.url);
        for (const file of (await readdir(dir))
            .filter((entry) => entry.endsWith(".sql"))
            .sort())
            await pg.exec(await readFile(new URL(file, dir), "utf8"));
        for (const [id, name] of [
            [buyer, "Buyer"],
            [admin, "Admin"],
            [approver, "Approver"],
            [alternate, "Alternate"],
            [outsider, "Foreign admin"],
        ])
            await query(
                "INSERT INTO app_users(id,issuer,subject,email,display_name,email_verified) VALUES ($1,'purchasing-fixture',$2,'purchasing@example.test',$3,true)",
                [id, id, name],
            );
        await query(
            "INSERT INTO organizations(id,name,kind) VALUES ($1,'Purchasing fixture','buyer'),($2,'Other fixture','buyer')",
            [organization, foreign],
        );
        await query(
            `INSERT INTO organization_memberships(organization_id,user_id,role) VALUES
            ($1,$2,'buyer'),($1,$2,'approver'),($1,$3,'organization-admin'),($1,$4,'approver'),
            ($1,$5,'approver'),($6,$7,'organization-admin')`,
            [
                organization,
                buyer,
                admin,
                approver,
                alternate,
                foreign,
                outsider,
            ],
        );
        await query(
            "INSERT INTO account_carts(user_id,catalog_mode) VALUES ($1,'demo')",
            [buyer],
        );
        await query(
            "INSERT INTO account_cart_items(user_id,catalog_mode,product_id,quantity) VALUES ($1,'demo','safety-glasses',4)",
            [buyer],
        );

        const location = {
            action: "dimension",
            id: randomUUID(),
            kind: "location",
            code: "LAB",
            name: "Lab",
            active: true,
        };
        await assert.rejects(() => change(buyer, location), AccessDenied);
        await assert.rejects(() => change(outsider, location), AccessDenied);
        await assert.rejects(() => read(outsider), AccessDenied);
        await change(admin, location);
        const foreignLocation = { ...location, id: randomUUID() };
        await changeOrganizationPurchasing(
            session(outsider),
            foreign,
            foreignLocation,
            database,
        );
        await assert.rejects(
            () => change(admin, foreignLocation),
            AccessDenied,
        );
        await assert.rejects(() =>
            change(admin, {
                ...location,
                id: randomUUID(),
                kind: "platform-admin",
            }),
        );

        const policy = {
            action: "policy",
            approverId: buyer,
            limitCents: 2500,
            revision: 0,
        };
        await assert.rejects(
            () => change(admin, { ...policy, approverId: outsider }),
            /active approver/,
        );
        await change(admin, policy);
        const data = await read(buyer);
        assert.equal(data.preview?.subtotalCents, 4980);
        assert.deepEqual(data.approvers, []);
        const request = {
            action: "submit",
            id: randomUUID(),
            title: "Shop protective gear",
            note: "New staff",
            revision: data.preview!.revision,
            priceHash: data.preview!.priceHash,
            policyRevision: data.policy!.revision,
            dimensions: [location.id],
        };
        await assert.rejects(
            () => change(buyer, request),
            /different approver/,
        );
        await change(admin, { ...policy, approverId: approver, revision: 1 });
        await assert.rejects(() => change(buyer, request), /policy changed/);
        await assert.rejects(
            () => change(buyer, { ...request, policyRevision: 2 }),
            /per-requisition limit/,
        );
        await change(admin, {
            ...policy,
            approverId: approver,
            limitCents: 5000,
            revision: 2,
        });
        await assert.rejects(
            () => change(admin, { ...policy, revision: 2 }),
            /settings changed/,
        );
        const submission = { ...request, policyRevision: 3 };
        await assert.rejects(
            () =>
                change(buyer, {
                    ...submission,
                    dimensions: [foreignLocation.id],
                }),
            /from your organization/,
        );
        await assert.rejects(
            () => change(buyer, { ...submission, priceHash: "0".repeat(64) }),
            /prices changed/,
        );
        await assert.rejects(() => change(approver, submission), AccessDenied);
        assert.equal(await change(buyer, submission), submission.id);
        assert.equal(await change(buyer, submission), submission.id);
        await assert.rejects(
            () => change(buyer, { ...submission, note: "Changed" }),
            /different request/,
        );
        await assert.rejects(
            () => read(alternate, submission.id),
            AccessDenied,
        );
        await assert.rejects(() => read(outsider, submission.id), AccessDenied);
        assert.equal((await read(approver)).requests.awaitingYou, 1);
        assert.equal((await read(admin)).requests.open, 1);
        assert.equal(
            (await read(buyer, submission.id)).detail?.dimensions[0].name,
            "Lab",
        );
        await change(admin, {
            ...location,
            name: "Relocated lab",
            active: false,
        });
        await assert.rejects(
            () =>
                query(
                    "UPDATE organization_requisitions SET title='changed' WHERE id=$1",
                    [submission.id],
                ),
            /immutable/,
        );
        assert.equal(
            (await read(admin, submission.id)).detail?.dimensions[0].name,
            "Lab",
        );

        const approve = {
            action: "approve",
            id: randomUUID(),
            requisitionId: submission.id,
            note: "",
        };
        await assert.rejects(() => change(buyer, approve), AccessDenied);
        await assert.rejects(() => change(alternate, approve), AccessDenied);
        await assert.rejects(
            () => change(approver, { ...approve, action: "reject" }),
            /reason for rejection/,
        );
        const reject = {
            ...approve,
            action: "reject",
            note: "Select the correct location",
        };
        assert.equal(await change(approver, reject), submission.id);
        assert.equal(await change(approver, reject), submission.id);
        await assert.rejects(
            () => change(approver, { ...approve, id: randomUUID() }),
            /already has a decision/,
        );
        await assert.rejects(
            () =>
                query(
                    "DELETE FROM organization_requisition_events WHERE id=$1",
                    [reject.id],
                ),
            /immutable/,
        );

        const revised = {
            ...submission,
            id: randomUUID(),
            previousId: submission.id,
            dimensions: [],
        };
        await change(buyer, revised);
        await assert.rejects(
            () => change(buyer, { ...revised, id: randomUUID() }),
            /latest rejected/,
        );
        await query(
            "DELETE FROM organization_memberships WHERE organization_id=$1 AND user_id=$2",
            [organization, approver],
        );
        assert.equal((await read(admin)).requests.blocked, 1);
        await assert.rejects(
            () => change(approver, { ...approve, requisitionId: revised.id }),
            AccessDenied,
        );
        const reroute = {
            action: "reroute",
            id: randomUUID(),
            requisitionId: revised.id,
            approverId: alternate,
            note: "Role reassigned",
        };
        await assert.rejects(
            () => change(admin, { ...reroute, approverId: buyer }),
            /own requisition/,
        );
        await change(admin, reroute);
        await change(alternate, {
            ...approve,
            id: randomUUID(),
            requisitionId: revised.id,
        });
        const accepted = await read(buyer, revised.id);
        assert.equal(accepted.detail?.version, 2);
        assert.equal(accepted.detail?.status, "approved");
        assert.equal(accepted.detail?.subtotalCents, 4980);
        assert.deepEqual(
            accepted.events.map(({ action }) => action),
            ["rerouted", "approved"],
        );
        assert.equal(accepted.orders.count, 0);
        assert.equal(accepted.preview?.subtotalCents, 4980);
        assert.deepEqual(
            await organizationOrderApproval(
                database,
                organization,
                buyer,
                "demo",
                accepted.preview!.priceHash,
            ),
            { required: true, id: revised.id },
        );
        assert.deepEqual(
            await organizationOrderApproval(
                database,
                organization,
                alternate,
                "demo",
                accepted.preview!.priceHash,
            ),
            { required: true, id: null },
        );

        const {
            rows: [{ id: orderId }],
        } = await query<{ id: string }>(
            "INSERT INTO orders(organization_id,idempotency_key,status,subtotal_cents,is_sandbox) VALUES($1,'purchase-fixture','fulfillment_pending',4980,true) RETURNING id",
            [organization],
        );
        await query(
            "INSERT INTO sandbox_order_details(order_id,user_id,request_id,request_hash,shipping_snapshot) VALUES($1,$2,$3,'fixture','{}')",
            [orderId, buyer, randomUUID()],
        );
        await query(
            "INSERT INTO organization_requisition_orders(requisition_id,order_id) VALUES ($1,$2)",
            [revised.id, orderId],
        );
        assert.deepEqual(
            await organizationOrderApproval(
                database,
                organization,
                buyer,
                "demo",
                accepted.preview!.priceHash,
            ),
            { required: true, id: null },
        );
        await query(
            "INSERT INTO sandbox_fulfillment_jobs(order_id,supplier) VALUES($1,'Grainger')",
            [orderId],
        );
        await query(
            "INSERT INTO sandbox_fulfillment_events(order_id,supplier,event_id,actor_id,request_hash,status,reason) VALUES($1,'Grainger',$2,$3,'fixture','rejected','Fixture')",
            [orderId, randomUUID(), admin],
        );
        assert.deepEqual((await read(admin)).orders, {
            count: 1,
            spend: 4980,
            shippingExceptions: 1,
        });
        assert.deepEqual((await read(alternate)).orders, {
            count: 0,
            spend: 0,
            shippingExceptions: 0,
        });
        assert.equal(
            (
                await organizationPurchasing(
                    session(outsider),
                    foreign,
                    undefined,
                    1,
                    database,
                )
            ).orders.spend,
            0,
        );

        await query(
            "UPDATE orders SET created_at='2026-03-09T06:59:59Z' WHERE id=$1",
            [orderId],
        );
        await query("UPDATE app_users SET display_name='  =1+1' WHERE id=$1", [
            buyer,
        ]);
        await query(
            `INSERT INTO order_items(order_id,supplier,sku_snapshot,description_snapshot,uom_snapshot,quantity,unit_price_cents)
                     VALUES ($1,'Grainger','DEMO-GR-001','Fixture','each',4,1245)`,
            [orderId],
        );
        const march = { from: "2026-03-08", to: "2026-03-08" };
        const report = (id: string, group: string, dates = march) =>
            organizationSpend(
                session(id),
                organization,
                { group, ...dates },
                false,
                database,
            );
        assert.equal(
            (await report(admin, "category")).rows[0].label,
            "Safety & PPE",
        );
        assert.deepEqual((await report(admin, "supplier")).rows, [
            {
                key: "Grainger",
                label: "Grainger",
                subtotalCents: "4980",
                orders: 1,
                units: "4",
            },
        ]);
        assert.equal(
            (await report(admin, "department")).rows[0].label,
            "Unclassified",
        );
        assert.equal((await report(admin, "period")).rows[0].label, "2026-03");
        assert.deepEqual(
            (
                await report(admin, "supplier", {
                    from: "2026-03-09",
                    to: "2026-03-09",
                })
            ).rows,
            [],
        );
        const csv = await report(admin, "user");
        assert.match(
            spendCsv(csv.filters, csv.rows),
            /"'  =1\+1",1,4,49\.80,2026-03-08/,
        );
        await assert.rejects(() => report(alternate, "supplier"), AccessDenied);
        await assert.rejects(() => report(outsider, "supplier"), AccessDenied);
        await assert.rejects(
            () =>
                report(admin, "supplier", {
                    from: "2026-02-30",
                    to: "2026-03-08",
                }),
            /valid start/,
        );
    } finally {
        if (mode === undefined) delete process.env.CATALOG_MODE;
        else process.env.CATALOG_MODE = mode;
        await pg.close();
    }
});
