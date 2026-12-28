import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { cp, readFile } from "node:fs/promises";
import { chromium, devices } from "playwright";
import { createAccountSession, type AuthDatabase } from "../lib/auth/session";
import { sessionCookie } from "../lib/auth/settings";
import {
    migrateBenchmarkDatabase,
    withBenchmarkApp,
    withBenchmarkDatabase,
} from "./lib/benchmark";

const root = new URL("../", import.meta.url);
const issuer = "http://127.0.0.1:1/realms/finance-fixture";
const clientId = "finance-fixture";
const clientSecret = randomBytes(24).toString("base64url");
const secret = randomBytes(32).toString("base64url");
const day = "2026-03-08";
const dateQuery = `from=${day}&to=${day}`;
const financePath = "/admin/finance";
const exportPath = `/api/admin/finance/export?${dateQuery}&report=orders`;

function observeChartMotion() {
    new MutationObserver(() => {
        if (
            document.querySelector("path.recharts-line-curve[stroke-dasharray]")
        )
            document.documentElement.dataset.chartMotionObserved = "true";
    }).observe(document, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ["stroke-dasharray"],
    });
}

async function main() {
    await cp(
        new URL(".next/static", root),
        new URL(".next/standalone/.next/static", root),
        { recursive: true },
    );
    await cp(
        new URL("public", root),
        new URL(".next/standalone/public", root),
        { recursive: true },
    );
    await withBenchmarkDatabase("dashboard", async (db, url) => {
        await migrateBenchmarkDatabase(db);
        const org = randomUUID();
        await db.query(
            "INSERT INTO organizations(id,name,kind) VALUES($1,'Fixture organization','buyer')",
            [org],
        );
        await db.query(
            `
            WITH inserted AS (
                INSERT INTO orders(idempotency_key,organization_id,created_at,subtotal_cents,is_sandbox,status)
                VALUES ('finance-fixture-placed',$1,'2026-03-08T08:00Z',8000,true,'fulfillment_pending'),
                       ('finance-fixture-history',NULL,'2026-03-08T07:59Z',1600,true,'accepted'),
                       ('finance-fixture-live',NULL,'2026-03-08T08:00Z',900000,false,'accepted')
                RETURNING id,idempotency_key
            ) INSERT INTO order_items(order_id,supplier,sku_snapshot,description_snapshot,uom_snapshot,quantity,unit_price_cents)
              SELECT id,'Grainger','FIX-GR-01','Fixture gloves','box',2,2600 FROM inserted WHERE idempotency_key='finance-fixture-placed'
              UNION ALL SELECT id,'Staples','=1+1','Fixture paper','box',1,2600 FROM inserted WHERE idempotency_key='finance-fixture-placed'
              UNION ALL SELECT id,'Grainger','FIX-GR-01','Fixture gloves','box',1,1600 FROM inserted WHERE idempotency_key='finance-fixture-history'
              UNION ALL SELECT id,'Grainger','LIVE-ONLY','Private live order','box',1,900000 FROM inserted WHERE idempotency_key='finance-fixture-live'
        `,
            [org],
        );

        await withBenchmarkApp(
            url,
            {
                CATALOG_MODE: "demo",
                AUTH_ENABLED: "true",
                SANDBOX_ORDERS_ENABLED: "true",
                AUTH_SECRET: secret,
                KEYCLOAK_ISSUER: issuer,
                KEYCLOAK_CLIENT_ID: clientId,
                KEYCLOAK_CLIENT_SECRET: clientSecret,
                KEYCLOAK_ALLOW_HTTP: "true",
                KEYCLOAK_INTERNAL_ORIGIN: "",
            },
            async (origin) => {
                const browser = await chromium.launch();
                try {
                    async function fixture(role: string, mobile = false) {
                        const token = await createAccountSession(
                            {
                                origin,
                                issuer,
                                secret,
                                clientId,
                                clientSecret,
                                allowHttp: true,
                            },
                            {
                                issuer,
                                subject: role,
                                name: `Fixture ${role}`,
                                email: `${role}@example.test`,
                                emailVerified: true,
                                roles: ["customer", role],
                                sid: null,
                                tokenExpiresAt: new Date(Date.now() + 900_000),
                            },
                            {
                                access_token: "fixture",
                                token_type: "bearer",
                                expires_in: 900,
                            },
                            undefined,
                            db as unknown as AuthDatabase,
                        );
                        const context = await browser.newContext(
                            mobile
                                ? {
                                      ...devices["Pixel 7"],
                                      viewport: { width: 390, height: 760 },
                                      colorScheme: "dark",
                                  }
                                : { viewport: { width: 1366, height: 900 } },
                        );
                        await context.addCookies([
                            { name: sessionCookie, value: token, url: origin },
                        ]);
                        const page = await context.newPage();
                        page.setDefaultTimeout(10000);
                        return page;
                    }
                    const finance = await fixture("finance");
                    const support = await fixture("support");
                    const mobile = await fixture("platform-admin", true);
                    assert.equal(
                        (await fetch(origin + exportPath)).status,
                        401,
                    );
                    assert.equal(
                        (
                            await support.request.get(origin + exportPath)
                        ).status(),
                        403,
                    );
                    const denied = await support.request.get(
                        origin + `${financePath}?${dateQuery}`,
                    );
                    assert.doesNotMatch(
                        await denied.text(),
                        /Fixture gloves|Merchandise trend/,
                    );
                    await support.goto(origin + "/admin");
                    assert.equal(
                        await support
                            .getByRole("link", { name: "Finance", exact: true })
                            .count(),
                        0,
                    );

                    await finance.goto(origin + "/admin");
                    await finance
                        .getByRole("link", { name: "Open finance" })
                        .click();
                    await finance
                        .getByRole("heading", { name: "Finance", exact: true })
                        .waitFor();
                    await finance.getByLabel("From (Pacific)").fill(day);
                    await finance.getByLabel("To (Pacific)").fill(day);
                    await finance
                        .getByRole("button", { name: "Apply filters" })
                        .click();
                    await finance
                        .getByRole("link", { name: "1 order with exceptions" })
                        .waitFor();
                    const ledger = finance.getByRole("table", {
                        name: "Sandbox order amounts and exceptions",
                    });
                    assert.match(
                        await ledger.innerText(),
                        /\$80\.00[\s\S]*\$78\.00[\s\S]*Subtotal mismatch/,
                    );
                    assert.doesNotMatch(
                        await ledger.innerText(),
                        /Private live order/,
                    );
                    assert.equal(await ledger.getByRole("link").count(), 0);
                    await finance
                        .getByText("View trend data", { exact: true })
                        .click();
                    assert.match(
                        await finance
                            .getByRole("table", {
                                name: "Merchandise and orders by day",
                            })
                            .innerText(),
                        /Mar 8[\s\S]*\$78\.00/,
                    );

                    const otherOrg = randomUUID();
                    await db.query(
                        "INSERT INTO organizations(id,name,kind) VALUES($1,'Other fixture organization','buyer')",
                        [otherOrg],
                    );
                    await db.query(
                        `WITH added AS (
                            INSERT INTO orders(idempotency_key,organization_id,created_at,subtotal_cents,is_sandbox,status)
                            VALUES ('other-finance-org',$1,'2026-03-08T10:00Z',3500,true,'accepted') RETURNING id
                        ) INSERT INTO order_items(order_id,supplier,sku_snapshot,description_snapshot,uom_snapshot,quantity,unit_price_cents)
                          SELECT id,'Staples','OTHER-ORG-SKU','Other organization fixture','box',1,3500 FROM added`,
                        [otherOrg],
                    );
                    await finance.goto(origin + financePath + "?" + dateQuery);
                    const buyingContext = finance.getByRole("combobox", {
                        name: "Buying context",
                    });
                    await buyingContext.selectOption({
                        label: "Fixture organization",
                    });
                    await finance
                        .getByLabel("Supplier")
                        .selectOption("Staples");
                    await finance
                        .getByRole("combobox", { name: /Order ledger/ })
                        .selectOption("exceptions");
                    await finance
                        .getByRole("button", { name: "Apply filters" })
                        .click();
                    await ledger
                        .getByRole("columnheader", { name: "Staples subtotal" })
                        .waitFor();
                    assert.equal(
                        new URL(finance.url()).searchParams.get("context"),
                        org,
                    );
                    assert.equal(await buyingContext.inputValue(), org);
                    assert.match(await ledger.innerText(), /\$26\.00/);
                    assert.equal(
                        await finance
                            .getByRole("rowheader", {
                                name: "Grainger",
                                exact: true,
                            })
                            .count(),
                        0,
                    );
                    const products = finance.getByRole("button", {
                        name: "Download product CSV",
                    });
                    const [download] = await Promise.all([
                        finance.waitForEvent("download"),
                        products.click(),
                    ]);
                    assert.match(
                        download.suggestedFilename(),
                        /^aviate-sandbox-products-/,
                    );
                    assert.equal(await download.failure(), null);
                    const productCsv = await readFile(
                        await download.path(),
                        "utf8",
                    );
                    assert.match(
                        productCsv,
                        /^Supplier,SKU,Product,Placed orders,Units,/,
                    );
                    assert.match(
                        productCsv,
                        /"Staples","'=1\+1","Fixture paper",1,1,26\.00/,
                    );
                    assert.doesNotMatch(productCsv, /OTHER-ORG-SKU/);

                    const orderButton = finance.getByRole("button", {
                        name: "Download order CSV",
                    });
                    const [orderDownload, csv] = await Promise.all([
                        finance.waitForEvent("download"),
                        finance.waitForResponse(
                            (response) =>
                                new URL(response.url()).searchParams.get(
                                    "report",
                                ) === "orders",
                        ),
                        orderButton.click(),
                    ]);
                    assert.equal(csv.status(), 200);
                    assert.equal(
                        new URL(csv.url()).searchParams.get("context"),
                        org,
                    );
                    assert.match(csv.headers()["content-type"], /^text\/csv/);
                    assert.match(csv.headers()["cache-control"], /no-store/);
                    assert.match(
                        orderDownload.suggestedFilename(),
                        /^aviate-sandbox-orders-.*\.csv$/,
                    );
                    const orderCsv = await readFile(
                        await orderDownload.path(),
                        "utf8",
                    );
                    assert.match(orderCsv, /^Sandbox order ID,Placed UTC,/);
                    assert.match(
                        orderCsv,
                        /80\.00,78\.00,26\.00,1,"Subtotal mismatch"/,
                    );
                    assert.doesNotMatch(orderCsv, /Other fixture organization/);
                    assert.equal(
                        (
                            await finance.request.get(
                                origin +
                                    exportPath +
                                    "&context=" +
                                    randomUUID(),
                            )
                        ).status(),
                        400,
                    );
                    assert.equal(
                        (
                            await finance.request.get(
                                origin +
                                    exportPath +
                                    "&context=all&context=" +
                                    org,
                            )
                        ).status(),
                        400,
                    );

                    await mobile.goto(origin + `${financePath}?${dateQuery}`);
                    await mobile
                        .getByRole("heading", { name: "Top products" })
                        .waitFor();
                    assert.equal(
                        await mobile.evaluate(
                            () =>
                                document.documentElement.scrollWidth <=
                                window.innerWidth,
                        ),
                        true,
                    );
                    assert.equal(
                        await mobile.locator("html").getAttribute("data-theme"),
                        "dark",
                    );
                    const fixturesExport = await db.query(
                        "SELECT report,row_count,filters->>'supplier' AS supplier,filters->>'organizationId' AS organization FROM finance_export_events ORDER BY id",
                    );
                    assert.deepEqual(fixturesExport.rows, [
                        {
                            report: "products",
                            row_count: 1,
                            supplier: "Staples",
                            organization: org,
                        },
                        {
                            report: "orders",
                            row_count: 1,
                            supplier: "Staples",
                            organization: org,
                        },
                    ]);
                    console.log(
                        "PASS Finance navigation, scoped metrics, trend, mobile and audited CSV downloads",
                    );

                    await finance.emulateMedia({
                        reducedMotion: "no-preference",
                    });
                    await finance.addInitScript(observeChartMotion);
                    await finance.goto(origin + financePath + "?" + dateQuery);
                    await finance
                        .getByRole("link", { name: "Open analytics" })
                        .click();
                    await finance
                        .getByRole("heading", {
                            name: "Analytics",
                            exact: true,
                        })
                        .waitFor();
                    await finance
                        .getByText(
                            "Financial and inventory performance · Sample data",
                            { exact: true },
                        )
                        .waitFor();
                    await finance
                        .locator(".analytics-plot .recharts-wrapper")
                        .last()
                        .waitFor();
                    assert.equal(
                        await finance
                            .locator(".analytics-plot .recharts-wrapper")
                            .count(),
                        4,
                    );
                    await finance
                        .locator("html[data-chart-motion-observed='true']")
                        .waitFor({ state: "attached" });
                    await finance
                        .getByLabel("Financial period")
                        .selectOption("3");
                    const totals = finance
                        .getByRole("definition")
                        .filter({ hasText: "$337,400" });
                    assert.equal(await totals.count(), 1);
                    await finance
                        .getByText("View sales and gross profit data", {
                            exact: true,
                        })
                        .click();
                    const sales = finance.getByRole("table", {
                        name: "Sales and gross profit sample values",
                    });
                    assert.equal(await sales.getByRole("row").count(), 4);
                    const deniedAnalytics = await support.request.get(
                        origin + "/admin/analytics",
                    );
                    assert.doesNotMatch(
                        await deniedAnalytics.text(),
                        /Financial and inventory performance/,
                    );

                    await mobile.emulateMedia({ reducedMotion: "reduce" });
                    await mobile.addInitScript(observeChartMotion);
                    await mobile.goto(origin);
                    const burger = mobile.getByRole("button", {
                        name: "Toggle navigation",
                    });
                    await burger.click();
                    const menu = mobile.getByRole("navigation", {
                        name: "Main navigation",
                    });
                    await menu
                        .getByRole("link", { name: "Quick order" })
                        .waitFor();
                    assert.equal(
                        await menu.evaluate(
                            (panel) =>
                                getComputedStyle(panel).transitionDuration,
                        ),
                        "0s",
                    );
                    await mobile.keyboard.press("Tab");
                    await mobile.keyboard.press("Escape");
                    assert.equal(
                        await burger.getAttribute("aria-expanded"),
                        "false",
                    );
                    assert.equal(
                        await burger.evaluate(
                            (element) => element === document.activeElement,
                        ),
                        true,
                    );
                    await burger.click();
                    await menu
                        .getByRole("link", { name: "Analytics", exact: true })
                        .click();
                    await mobile
                        .locator(".analytics-plot .recharts-wrapper")
                        .last()
                        .waitFor();
                    await mobile.locator("path.recharts-line-curve").waitFor();
                    assert.equal(
                        await mobile
                            .locator("html")
                            .getAttribute("data-chart-motion-observed"),
                        null,
                    );
                    assert.equal(
                        await mobile
                            .getByRole("button", { name: "Toggle navigation" })
                            .getAttribute("aria-expanded"),
                        "false",
                    );
                    assert.equal(
                        await mobile.evaluate(
                            () =>
                                document.documentElement.scrollWidth <=
                                window.innerWidth,
                        ),
                        true,
                    );

                    await support.emulateMedia({
                        reducedMotion: "no-preference",
                    });
                    await support.goto(origin);
                    await support.evaluate(() => {
                        document.addEventListener("transitionrun", (event) => {
                            if (
                                event.target instanceof HTMLElement &&
                                event.target.matches(
                                    ".header-navigation-panel",
                                ) &&
                                event.propertyName === "opacity"
                            ) {
                                document.documentElement.dataset.menuMotion =
                                    event.target.dataset.open;
                            }
                        });
                    });
                    await support
                        .getByRole("button", { name: "Toggle navigation" })
                        .click();
                    await support
                        .locator("html[data-menu-motion='true']")
                        .waitFor({ state: "attached" });
                    const supportMenu = support.getByRole("navigation", {
                        name: "Main navigation",
                    });
                    assert.equal(
                        await supportMenu
                            .getByRole("link", {
                                name: "Analytics",
                                exact: true,
                            })
                            .count(),
                        0,
                    );
                    await support
                        .locator(".header-navigation-panel")
                        .evaluate((panel) =>
                            Promise.all(
                                panel
                                    .getAnimations()
                                    .map((animation) => animation.finished),
                            ),
                        );
                    await support
                        .getByRole("link", { name: "Aviate Supply home" })
                        .click();
                    await support
                        .locator("html[data-menu-motion='false']")
                        .waitFor({ state: "attached" });
                    assert.equal(
                        await support
                            .getByRole("button", { name: "Toggle navigation" })
                            .getAttribute("aria-expanded"),
                        "false",
                    );
                    console.log(
                        "PASS Recharts sample analytics, period filters and role-aware header dropdown",
                    );
                    console.log(
                        "PASS chart reveal, dropdown open and close transitions, and reduced-motion settings",
                    );

                    await db.query(`
                    INSERT INTO orders(idempotency_key,created_at,subtotal_cents,is_sandbox,status)
                    SELECT 'finance-volume-' || n,'2026-03-08T20:00Z',0,true,'pending_approval' FROM generate_series(1,5001) n
                `);
                    await finance.goto(origin + financePath + "?" + dateQuery);
                    let unexpectedDownloads = 0;
                    finance.on("download", () => unexpectedDownloads++);
                    const [oversized] = await Promise.all([
                        finance.waitForResponse((response) =>
                            response
                                .url()
                                .includes("/api/admin/finance/export"),
                        ),
                        finance
                            .getByRole("button", { name: "Download order CSV" })
                            .click(),
                    ]);
                    assert.equal(oversized.status(), 422);
                    await finance
                        .getByRole("alert")
                        .filter({ hasText: "Choose a shorter date range" })
                        .waitFor();
                    await finance.route(
                        "**/api/admin/finance/export?**",
                        (route) =>
                            route.fulfill({
                                status: 200,
                                json: { results: [] },
                            }),
                    );
                    await finance
                        .getByRole("button", { name: "Download product CSV" })
                        .click();
                    await finance
                        .getByRole("alert")
                        .filter({ hasText: "did not return a CSV file" })
                        .waitFor();
                    assert.equal(unexpectedDownloads, 0);
                    assert.equal(
                        (await db.query("SELECT id FROM finance_export_events"))
                            .rowCount,
                        2,
                    );
                    console.log(
                        "PASS oversized and non-CSV responses display errors without downloading a file",
                    );
                } finally {
                    await browser.close();
                }
            },
        );
    });
}

void main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
