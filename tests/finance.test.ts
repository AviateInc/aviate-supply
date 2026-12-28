import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import type { AccountSession, AuthDatabase } from "../lib/auth/session";
import { AccessDenied } from "../lib/auth/permissions";
import { exportFinance, readFinance } from "../lib/finance";
import { financeFilters, financeHref } from "../lib/finance-filters";
import { createTestPostgres } from "./support/postgres";

test("finance filter defaults use Pacific Time and give an equal previous period", () => {
    const defaults = financeFilters({}, new Date("2026-03-09T06:59:59Z"));
    assert.deepEqual(
        [
            defaults.from,
            defaults.to,
            defaults.previousFrom,
            defaults.previousTo,
            defaults.interval,
        ],
        ["2026-02-07", "2026-03-08", "2026-01-08", "2026-02-06", "day"],
    );
    assert.throws(() => financeFilters({ from: "2026-02-30" }), /valid dates/);
    assert.throws(
        () => financeFilters({ from: "2020-01-01", to: "2026-03-08" }),
        /366 days/,
    );
    assert.throws(
        () => financeFilters({ supplier: ["Grainger", "Staples"] }),
        /valid dates/,
    );
    const org = randomUUID();
    assert.throws(
        () => financeFilters({ context: [org, "all"] }),
        /buying context/,
    );
    assert.throws(
        () => financeFilters({ context: "invalid-organization" }),
        /buying context/,
    );
    const scoped = financeFilters({
        context: org.toUpperCase(),
        view: "exceptions",
    });
    assert.equal(scoped.organizationId, org);
    assert.equal(scoped.context, "organization");
    for (const options of [
        { page: 2 },
        { report: "orders" },
        { report: "products" },
    ] as const) {
        const url = new URL(financeHref(scoped, options), "http://localhost");
        assert.equal(url.searchParams.get("context"), org);
    }
});

test("finance scopes sandbox totals, finds exceptions and audits safe exports", async () => {
    const pg = createTestPostgres();
    const query = pg.query.bind(pg);
    const database = {
        query,
        connect: async () => ({ query, release() {} }),
    } as unknown as AuthDatabase;
    const actor = randomUUID();
    const session = (...roles: string[]): AccountSession => ({
        user: {
            id: actor,
            email: "private-fixture@example.test",
            name: "Private Fixture",
            emailVerified: true,
        },
        roles,
        organizations: [],
    });
    const org = randomUUID();
    const filters = financeFilters({ from: "2026-03-08", to: "2026-03-08" });
    const order = async (
        key: string,
        time: string,
        total: number,
        organization: string | null,
        status = "accepted",
        sandbox = true,
        currency = "USD",
    ) =>
        (
            await query<{ id: string }>(
                `INSERT INTO orders(idempotency_key,created_at,subtotal_cents,organization_id,status,is_sandbox,currency) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
                [key, time, total, organization, status, sandbox, currency],
            )
        ).rows[0].id;
    const line = (
        orderId: string,
        supplier: string,
        sku: string,
        quantity: number,
        price: number,
    ) =>
        query(
            `INSERT INTO order_items(order_id,supplier,sku_snapshot,description_snapshot,uom_snapshot,quantity,unit_price_cents) VALUES ($1,$2,$3,'+Fixture product','each',$4,$5)`,
            [orderId, supplier, sku, quantity, price],
        );

    try {
        const dir = new URL("../db/", import.meta.url);
        for (const file of (await readdir(dir))
            .filter((name) => name.endsWith(".sql"))
            .sort())
            await pg.exec(await readFile(new URL(file, dir), "utf8"));
        await query(
            "INSERT INTO app_users(id,issuer,subject,email,display_name,email_verified) VALUES($1,'fixture','actor','private-fixture@example.test','Private Fixture',true)",
            [actor],
        );
        await query(
            "INSERT INTO organizations(id,name,kind) VALUES ($1,'  =20+10','buyer')",
            [org],
        );
        const prev = await order("prior", "2026-03-08T07:59:59Z", 700, org);
        await line(prev, "Grainger", "GR-1", 1, 700);
        const multi = await order("start", "2026-03-08T08:00:00Z", 2100, org);
        await line(multi, "Grainger", "GR-1", 2, 600);
        await line(multi, "Staples", "=FORMULA", 1, 800);
        await query(
            "INSERT INTO sandbox_order_details(order_id,user_id,request_id,request_hash,shipping_snapshot) VALUES($1,$2,$3,'fixture','{}')",
            [multi, actor, randomUUID()],
        );
        await query(
            "INSERT INTO sandbox_fulfillment_jobs(order_id,supplier) VALUES($1,'Staples')",
            [multi],
        );
        await query(
            `INSERT INTO sandbox_fulfillment_events(order_id,supplier,event_id,actor_id,request_hash,status,reason) VALUES($1,'Staples',$2,$3,'fixture','rejected','private-supplier-reason')`,
            [multi, randomUUID(), actor],
        );
        const last = await order(
            "end",
            "2026-03-09T06:59:59Z",
            900,
            null,
            "fulfillment_pending",
        );
        await line(last, "Staples", "=FORMULA", 3, 300);
        const pending = await order(
            "pending",
            "2026-03-08T18:00:00Z",
            100,
            org,
            "pending_approval",
        );
        await line(pending, "Grainger", "GR-2", 1, 100);
        const cancelled = await order(
            "cancelled",
            "2026-03-08T18:00:00Z",
            100,
            null,
            "cancelled",
        );
        await line(cancelled, "Grainger", "GR-3", 1, 100);
        const absent = await order("missing", "2026-03-08T19:00:00Z", 20, null);
        await order("next", "2026-03-09T07:00:00Z", 90000, org);
        await order(
            "other-currency",
            "2026-03-08T20:00:00Z",
            90000,
            org,
            "accepted",
            true,
            "EUR",
        );
        const live = await order(
            "live",
            "2026-03-08T20:00:00Z",
            90000,
            org,
            "accepted",
            false,
        );
        await line(live, "Grainger", "LIVE-ONLY", 1, 90000);

        await assert.rejects(
            () => readFinance(session("support"), filters, database),
            AccessDenied,
        );
        await assert.rejects(
            () =>
                exportFinance(session("customer"), filters, "orders", database),
            AccessDenied,
        );

        const finance = await readFinance(
            session("finance"),
            filters,
            database,
        );
        assert.deepEqual(finance.summary.current, {
            orders: 3,
            units: "6",
            merchandiseCents: "2900",
            averageCents: "967",
        });
        assert.deepEqual(finance.summary.previous, {
            orders: 1,
            units: "1",
            merchandiseCents: "700",
            averageCents: "700",
        });
        assert.equal(finance.summary.pending, 1);
        assert.equal(finance.summary.cancelled, 1);
        assert.equal(finance.summary.exceptions, 2);
        assert.deepEqual(finance.summary.trend, [
            { date: "2026-03-08", orders: 3, merchandiseCents: "2900" },
        ]);
        assert.deepEqual(finance.summary.suppliers, [
            {
                supplier: "Staples",
                orders: 2,
                units: "4",
                merchandiseCents: "1700",
            },
            {
                supplier: "Grainger",
                orders: 1,
                units: "2",
                merchandiseCents: "1200",
            },
        ]);
        assert.deepEqual(finance.summary.contexts, [
            { context: "organization", orders: 1, merchandiseCents: "2000" },
            { context: "unassigned", orders: 2, merchandiseCents: "900" },
        ]);
        assert.deepEqual(
            finance.products.map(({ sku }) => sku),
            ["=FORMULA", "GR-1"],
        );
        assert.equal(
            finance.orders.find(({ id }) => id === absent)?.missingLines,
            true,
        );
        assert.equal(
            finance.orders.find(({ id }) => id === multi)?.subtotalMismatch,
            true,
        );
        assert.equal(
            finance.orders.find(({ id }) => id === multi)?.supplierRejected,
            true,
        );
        assert.equal(finance.orders.length, 5);

        const narrowed = {
            ...filters,
            context: "organization",
            supplier: "Grainger",
            view: "exceptions",
        } as const;
        const partial = await readFinance(
            session("platform-admin"),
            narrowed,
            database,
        );

        assert.equal(partial.summary.current.merchandiseCents, "1200");
        assert.equal(partial.orders.length, 1);
        assert.equal(partial.orders[0].lineCents, "2000");
        assert.equal(partial.orders[0].subtotalCents, "2100");
        assert.equal(partial.orders[0].supplierRejected, false);

        const month = await readFinance(
            session("finance"),
            financeFilters({ from: "2026-03-01", to: "2026-04-01" }),
            database,
        );
        assert.deepEqual(
            month.summary.trend.map(({ date }) => date),
            ["2026-03-01", "2026-04-01"],
        );
        assert.equal(month.summary.trend[1].merchandiseCents, "0");

        const ordersCsv = await exportFinance(
            session("finance"),
            narrowed,
            "orders",
            database,
        );
        const productsCsv = await exportFinance(
            session("finance"),
            filters,
            "products",
            database,
        );
        assert.match(
            ordersCsv,
            /"'  =20\+10","Accepted",21\.00,20\.00,12\.00,2,"Subtotal mismatch"/,
        );
        assert.doesNotMatch(
            ordersCsv,
            /private-fixture|private-supplier-reason/,
        );
        assert.match(
            productsCsv,
            /"'=FORMULA","'\+Fixture product",2,4,17\.00/,
        );
        assert.doesNotMatch(productsCsv, /LIVE-ONLY/);

        const audited = (
            await query(
                "SELECT actor_id,report,row_count,filters->>'supplier' AS supplier FROM finance_export_events ORDER BY id",
            )
        ).rows;
        assert.deepEqual(audited, [
            {
                actor_id: actor,
                report: "orders",
                row_count: 1,
                supplier: "Grainger",
            },
            {
                actor_id: actor,
                report: "products",
                row_count: 2,
                supplier: "all",
            },
        ]);
        const otherOrg = randomUUID();
        await query(
            "INSERT INTO organizations(id,name,kind) VALUES ($1,'  =20+10','buyer')",
            [otherOrg],
        );
        const otherOrder = await order(
            "other-org",
            "2026-03-08T12:00:00Z",
            6100,
            otherOrg,
        );
        await line(otherOrder, "Staples", "=FORMULA", 1, 6100);
        const otherPrevious = await order(
            "other-org-prior",
            "2026-03-08T07:59:59Z",
            8000,
            otherOrg,
        );
        await line(otherPrevious, "Staples", "=FORMULA", 1, 8000);

        const scoped = financeFilters({
            from: filters.from,
            to: filters.to,
            context: org,
        });
        const report = await readFinance(session("finance"), scoped, database);
        assert.equal(report.summary.current.merchandiseCents, "2000");
        assert.equal(report.summary.previous.merchandiseCents, "700");
        assert.equal(report.summary.trend[0].merchandiseCents, "2000");
        assert.deepEqual(
            report.orders.map(({ id }) => id).sort(),
            [multi, pending].sort(),
        );
        assert.deepEqual(
            report.organizations.map(({ id }) => id),
            [org, otherOrg].sort(),
        );
        assert.ok(report.organizations.every(({ duplicate }) => duplicate));
        assert.equal(
            report.products.find(({ sku }) => sku === "=FORMULA")
                ?.merchandiseCents,
            "800",
        );

        const scopedOrders = await exportFinance(
            session("finance"),
            scoped,
            "orders",
            database,
        );
        assert.match(scopedOrders, /"'  =20\+10"/);
        assert.ok(scopedOrders.includes(multi));
        assert.ok(
            !scopedOrders.includes(otherOrder) && !scopedOrders.includes(last),
        );
        const scopedProducts = await exportFinance(
            session("finance"),
            scoped,
            "products",
            database,
        );
        assert.match(
            scopedProducts,
            /"'=FORMULA","'\+Fixture product",1,1,8\.00/,
        );

        const missing = { ...scoped, organizationId: randomUUID() };
        await assert.rejects(
            () => readFinance(session("finance"), missing, database),
            /existing organization/,
        );
        await assert.rejects(
            () =>
                exportFinance(session("finance"), missing, "orders", database),
            /existing organization/,
        );
        await assert.rejects(
            () =>
                exportFinance(session("support"), scoped, "products", database),
            AccessDenied,
        );
        assert.deepEqual(
            (
                await query(
                    `SELECT report,row_count,filters->>'organizationId' AS organization
                 FROM finance_export_events ORDER BY id`,
                )
            ).rows,
            [
                { report: "orders", row_count: 1, organization: null },
                { report: "products", row_count: 2, organization: null },
                { report: "orders", row_count: 2, organization: org },
                { report: "products", row_count: 2, organization: org },
            ],
        );
        await query("UPDATE app_users SET disabled_at=now() WHERE id=$1", [
            actor,
        ]);
        await assert.rejects(
            () => readFinance(session("finance"), filters, database),
            AccessDenied,
        );
        await assert.rejects(
            () => exportFinance(session("finance"), scoped, "orders", database),
            AccessDenied,
        );
    } finally {
        await pg.close();
    }
});
