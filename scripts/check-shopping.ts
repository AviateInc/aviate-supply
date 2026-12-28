import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { cp } from "node:fs/promises";
import { chromium, devices } from "playwright";
import { createAccountSession, type AuthDatabase } from "../lib/auth/session";
import { sessionCookie } from "../lib/auth/settings";
import {
    migrateBenchmarkDatabase,
    withBenchmarkApp,
    withBenchmarkDatabase,
} from "./lib/benchmark";

const root = new URL("../", import.meta.url);
const issuer = "http://127.0.0.1:1/realms/shopping-fixture";
const secret = randomBytes(32).toString("base64url");
const clientSecret = randomBytes(24).toString("base64url");
const clientId = "shopping-fixture";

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
    await withBenchmarkDatabase("checkout", async (database, url) => {
        await migrateBenchmarkDatabase(database);
        await database.query(`
            INSERT INTO products (id,sku,part_number,name,supplier,category,subcategory,brand,unit,uom,price_cents,active,
                availability,pack_size,minimum_order,order_multiple,variant_group,price_updated_at,shopping_details)
            VALUES
                ('lens-fixture','FIX-LENS','MODEL-40','Fixture safety lens','Grainger','Safety fixtures','Lenses','Fixture Optical','box','BX',900,true,
                 'out-of-stock',12,4,2,'lens',now(),'{"specifications":{"Lens tint":"Clear"},"leadTime":"Fixture lead time","shippingRestrictions":"Fixture freight restriction","certifications":["Fixture certification"],"documents":[{"name":"Fixture specification sheet","url":"https://example.test/lens.pdf"}],"substituteIds":["lens-alt"]}'),
                ('lens-alt','FIX-ALT','MODEL-41','Fixture replacement lens','Grainger','Safety fixtures','Lenses','Fixture Optical','box','BX',950,true,
                 'in-stock',12,4,2,'lens',now(),'{}')
        `);
        await withBenchmarkApp(
            url,
            { CATALOG_MODE: "live" },
            async (origin) => {
                const browser = await chromium.launch();
                try {
                    const page = await browser.newPage();
                    await page.goto(origin + "/catalog");
                    await page
                        .getByRole("link", { name: "Fixture Optical" })
                        .click();
                    await page
                        .getByRole("heading", { name: "Fixture Optical" })
                        .waitFor();
                    await page
                        .getByRole("combobox", { name: "Availability" })
                        .selectOption("in-stock");
                    await page.waitForURL(
                        (url) =>
                            url.searchParams.get("availability") === "in-stock",
                    );
                    await page
                        .getByRole("link", {
                            name: "Fixture replacement lens",
                            exact: true,
                        })
                        .waitFor();
                    assert.equal(
                        await page
                            .getByRole("link", {
                                name: "Fixture safety lens",
                                exact: true,
                            })
                            .count(),
                        0,
                    );
                    await page.goto(origin + "/catalog/lens-fixture");
                    await page
                        .getByRole("heading", { name: "Fixture safety lens" })
                        .waitFor();
                    await page
                        .getByRole("heading", {
                            name: "Supplier-listed alternatives",
                        })
                        .waitFor();
                    assert.match(
                        await page.getByRole("article").ariaSnapshot(),
                        /Out of stock[\s\S]*Fixture lead time[\s\S]*Fixture freight restriction[\s\S]*Lens tint[\s\S]*Fixture specification sheet[\s\S]*Fixture certification/,
                    );
                    assert.equal(
                        await page
                            .getByRole("button", {
                                name: "Add to cart",
                                exact: true,
                            })
                            .count(),
                        0,
                    );
                    console.log(
                        "PASS live-mode fixture taxonomy, availability filter, product details and out-of-stock alternatives",
                    );
                } finally {
                    await browser.close();
                }
            },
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
                        subject: "shopping-buyer",
                        name: "Shopping fixture",
                        email: "shopping@example.test",
                        emailVerified: true,
                        roles: ["customer"],
                        sid: null,
                        tokenExpiresAt: new Date(Date.now() + 900_000),
                    },
                    {
                        access_token: "fixture",
                        token_type: "bearer",
                        expires_in: 900,
                    },
                    undefined,
                    database as unknown as AuthDatabase,
                );
                const browser = await chromium.launch();
                try {
                    const account = await browser.newContext({
                        viewport: { width: 1280, height: 800 },
                        colorScheme: "light",
                    });
                    await account.addCookies([
                        { name: sessionCookie, value: token, url: origin },
                    ]);
                    const page = await account.newPage();
                    page.setDefaultTimeout(10_000);
                    await page.goto(origin + "/catalog");
                    await page
                        .getByRole("link", { name: "Eye protection" })
                        .click();
                    await page
                        .getByRole("heading", { name: "Eye protection" })
                        .waitFor();
                    const search = page.getByRole("textbox", {
                        name: "Search products",
                    });
                    await search.fill("DEMO-GR-001");
                    await search.press("Enter");
                    await page
                        .getByRole("link", {
                            name: "Clear-view safety glasses",
                            exact: true,
                        })
                        .waitFor();
                    await page
                        .getByRole("button", {
                            name: "Compare Clear-view safety glasses",
                            exact: true,
                        })
                        .click();
                    await page
                        .getByRole("button", {
                            name: "Compare Clear-view safety glasses · Demo 000001",
                            exact: true,
                        })
                        .click();
                    await page
                        .getByRole("table", {
                            name: "Selected products and specifications",
                        })
                        .waitFor();
                    assert.match(
                        await page.getByRole("table").ariaSnapshot(),
                        /rowheader "SKU"/,
                    );
                    await page
                        .getByRole("link", {
                            name: "Clear-view safety glasses",
                            exact: true,
                        })
                        .first()
                        .click();
                    await page
                        .getByRole("heading", {
                            name: "Clear-view safety glasses",
                        })
                        .waitFor();
                    await page
                        .getByRole("button", { name: "Save to shopping list" })
                        .click();
                    await page
                        .getByRole("status")
                        .filter({ hasText: "Saved to your shopping list" })
                        .waitFor();
                    await page
                        .getByRole("button", {
                            name: "Add to cart",
                            exact: true,
                        })
                        .click();
                    await page
                        .getByRole("status")
                        .filter({ hasText: "Added to your cart" })
                        .waitFor();
                    await page.getByRole("link", { name: "View cart" }).click();
                    const drawer = page.getByRole("dialog", {
                        name: /My cart/,
                    });
                    const saving = drawer
                        .getByRole("status")
                        .filter({ hasText: "in your cart" });
                    await saving.waitFor();
                    assert.match(
                        await saving.ariaSnapshot(),
                        /status[\s\S]*1 item in your cart/,
                    );
                    assert.equal(
                        await drawer.evaluate((modal) =>
                            modal.contains(document.activeElement),
                        ),
                        true,
                    );
                    const increase = drawer.getByRole("button", {
                        name: "Increase Clear-view safety glasses quantity",
                    });
                    await increase.press("Enter");
                    await drawer
                        .getByRole("status")
                        .filter({ hasText: "2 items in your cart" })
                        .waitFor();
                    assert.equal(
                        await increase.evaluate(
                            (button) => button === document.activeElement,
                        ),
                        true,
                    );
                    await drawer
                        .getByRole("button", {
                            name: "Decrease Clear-view safety glasses quantity",
                        })
                        .press("Enter");
                    await drawer
                        .getByRole("status")
                        .filter({ hasText: "1 item in your cart" })
                        .waitFor();
                    await drawer
                        .getByRole("button", {
                            name: "Save Clear-view safety glasses for later",
                        })
                        .press("Enter");
                    await drawer
                        .getByRole("heading", {
                            name: "Your next essentials start here.",
                        })
                        .waitFor();
                    const savedStatus = drawer.getByRole("status").filter({
                        hasText:
                            "Saved Clear-view safety glasses for later. 0 items in your cart.",
                    });
                    await savedStatus.waitFor();
                    assert.match(
                        await savedStatus.ariaSnapshot(),
                        /status[\s\S]*Saved Clear-view safety glasses for later/,
                    );
                    assert.equal(
                        await drawer
                            .getByRole("button", { name: "Close cart" })
                            .evaluate(
                                (button) => button === document.activeElement,
                            ),
                        true,
                    );
                    await page.keyboard.press("Escape");
                    await drawer.waitFor({ state: "hidden" });
                    assert.equal(
                        await page
                            .getByRole("button", { name: /Open cart/ })
                            .evaluate(
                                (button) => button === document.activeElement,
                            ),
                        true,
                    );

                    await page.goto(origin + "/quick-order");
                    await page
                        .getByLabel("Upload a CSV or TSV file")
                        .setInputFiles({
                            name: "items.csv",
                            mimeType: "text/csv",
                            buffer: Buffer.from(
                                "sku,quantity,supplier\nDEMO-ST-001,2,Staples\nMISSING,1,Grainger",
                            ),
                        });
                    await page
                        .getByRole("button", { name: "Review bulk items" })
                        .click();
                    const review = page.getByRole("region", {
                        name: "Review 2 rows",
                    });
                    await review.waitFor();
                    assert.match(
                        await review.ariaSnapshot(),
                        /No eligible match/,
                    );
                    assert.equal(
                        await review.evaluate(
                            (section) => section === document.activeElement,
                        ),
                        true,
                    );
                    await page
                        .getByRole("button", {
                            name: "Add selected items to cart",
                        })
                        .click();
                    await page
                        .getByRole("status")
                        .filter({ hasText: "Added 1 reviewed row" })
                        .waitFor();
                    await page.goto(origin + "/account/shopping");
                    await page
                        .getByRole("link", {
                            name: "Clear-view safety glasses",
                        })
                        .waitFor();
                    await page
                        .getByRole("button", {
                            name: "Request quote",
                            exact: true,
                        })
                        .click();
                    await page
                        .getByRole("heading", { name: /Version 1/ })
                        .waitFor();
                    await page
                        .getByRole("button", { name: "Use quote at checkout" })
                        .click();
                    await page.waitForURL("**/checkout?organization=public");
                    console.log(
                        "PASS keyboard search, comparison semantics, saved list, save-for-later, CSV review and checkout from a quote",
                    );

                    const mobile = await browser.newContext({
                        ...devices["Pixel 7"],
                        viewport: { width: 320, height: 760 },
                        colorScheme: "dark",
                    });
                    const phone = await mobile.newPage();
                    await phone.goto(origin);
                    await phone.keyboard.press("Tab");
                    assert.equal(
                        await phone
                            .getByRole("link", { name: "Skip to content" })
                            .evaluate((el) => el === document.activeElement),
                        true,
                    );
                    assert.equal(
                        await phone.locator("html").getAttribute("data-theme"),
                        "dark",
                    );
                    await phone
                        .getByRole("button", { name: "Dark mode" })
                        .click();
                    assert.equal(
                        await phone.locator("html").getAttribute("data-theme"),
                        "light",
                    );
                    await phone.reload();
                    assert.equal(
                        await phone.locator("html").getAttribute("data-theme"),
                        "light",
                    );
                    await phone
                        .getByRole("button", { name: "Toggle navigation" })
                        .click();
                    await phone
                        .getByRole("navigation", { name: "Main navigation" })
                        .getByRole("link", { name: "Quick order" })
                        .click();
                    await phone
                        .getByRole("heading", { name: "Quick order" })
                        .waitFor();
                    assert.equal(
                        await phone.evaluate(
                            () =>
                                document.documentElement.scrollWidth <=
                                window.innerWidth,
                        ),
                        true,
                    );
                    await phone
                        .getByLabel("SKU or part number", { exact: true })
                        .fill("DEMO-ST-001");
                    await phone
                        .getByRole("button", { name: "Find item" })
                        .click();
                    await phone
                        .getByRole("heading", { name: "Review 1 row" })
                        .waitFor();
                    assert.equal(
                        await phone.evaluate(
                            () =>
                                document.documentElement.scrollWidth <=
                                window.innerWidth,
                        ),
                        true,
                    );
                    console.log(
                        "PASS 320 px Chromium shopping, skip-link focus, theme switching and persisted theme",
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
