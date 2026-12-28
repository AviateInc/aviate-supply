import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { cp } from "node:fs/promises";
import { chromium, devices } from "playwright";
import sharp from "sharp";
import { createAccountSession, type AuthDatabase } from "../lib/auth/session";
import { sessionCookie } from "../lib/auth/settings";
import {
    migrateBenchmarkDatabase,
    withBenchmarkApp,
    withBenchmarkDatabase,
} from "./lib/benchmark";

const root = new URL("../", import.meta.url);
const issuer = "http://127.0.0.1:1/realms/account-followup";
const clientId = "account-followup";
const clientSecret = randomBytes(24).toString("base64url");
const secret = randomBytes(32).toString("base64url");
const address = {
    label: "Fixture",
    recipient: "Fixture purchaser",
    company: "Fixture Supply",
    line1: "100 Shipping Way",
    line2: "",
    city: "Sacramento",
    region: "CA",
    postalCode: "95814",
    country: "US",
    phone: "",
    instructions: "Private dock instructions",
};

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
    await withBenchmarkDatabase("checkout", async (db, url) => {
        await migrateBenchmarkDatabase(db);
        const organization = randomUUID();
        const foreign = randomUUID();
        await db.query(
            "INSERT INTO organizations(id,name,kind) VALUES ($1,'Main fixture','buyer'),($2,'Foreign fixture','buyer')",
            [organization, foreign],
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
                    async function fixture(
                        subject: string,
                        role: string,
                        org = organization,
                        mobile = false,
                    ) {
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
                                subject,
                                name: subject,
                                email: `${subject}@example.test`,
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
                            db as unknown as AuthDatabase,
                        );
                        const {
                            rows: [{ id }],
                        } = await db.query<{ id: string }>(
                            "SELECT id FROM app_users WHERE issuer=$1 AND subject=$2",
                            [issuer, subject],
                        );
                        await db.query(
                            "INSERT INTO organization_memberships(organization_id,user_id,role) VALUES($1,$2,$3)",
                            [org, id, role],
                        );
                        const context = await browser.newContext(
                            mobile
                                ? {
                                      ...devices["Pixel 7"],
                                      viewport: { width: 390, height: 760 },
                                  }
                                : {},
                        );
                        await context.addCookies([
                            { name: sessionCookie, value: token, url: origin },
                        ]);
                        const page = await context.newPage();
                        page.setDefaultTimeout(10000);
                        return {
                            id,
                            page,
                            post: (
                                path: string,
                                data: unknown,
                                source = origin,
                            ) =>
                                context.request.post(origin + path, {
                                    headers: { origin: source },
                                    data,
                                }),
                            get: (path: string) =>
                                context.request.get(origin + path),
                        };
                    }
                    const buyer = await fixture(
                        "buyer",
                        "buyer",
                        organization,
                        true,
                    );
                    const admin = await fixture("admin", "organization-admin");
                    const other = await fixture(
                        "foreign-admin",
                        "organization-admin",
                        foreign,
                    );

                    await buyer.page.goto(origin + "/account");
                    const photoPath = "/api/account/profile-photo";
                    const upload = buyer.page.getByLabel("Profile photo", {
                        exact: true,
                    });
                    const makePhoto = (background: string) =>
                        sharp({
                            create: {
                                width: 320,
                                height: 240,
                                channels: 3,
                                background,
                            },
                        })
                            .jpeg()
                            .withMetadata({ orientation: 6 })
                            .toBuffer();
                    await upload.setInputFiles({
                        name: "invalid.png",
                        mimeType: "image/png",
                        buffer: Buffer.from("invalid image fixture"),
                    });
                    await buyer.page
                        .getByRole("button", { name: "Save photo" })
                        .click();
                    await buyer.page
                        .getByRole("alert")
                        .filter({ hasText: "Choose a still JPEG" })
                        .waitFor();
                    async function savePhoto(background: string) {
                        await upload.setInputFiles({
                            name: "fixture.jpg",
                            mimeType: "image/jpeg",
                            buffer: await makePhoto(background),
                        });
                        await buyer.page
                            .getByRole("button", { name: "Save photo" })
                            .click();
                        await buyer.page
                            .getByRole("status")
                            .filter({ hasText: "Profile photo saved." })
                            .waitFor();
                        const avatar = buyer.page.getByRole("img", {
                            name: "Your profile photo",
                        });
                        const src = await avatar.evaluate(
                            (element) => (element as HTMLImageElement).src,
                        );
                        const url = new URL(src, origin);
                        assert.equal(url.origin, origin);
                        assert.equal(url.pathname, photoPath);
                        assert.ok(url.searchParams.has("v"));
                        return url.pathname + url.search;
                    }
                    const firstPhoto = await savePhoto("#273d56");
                    const stored = await buyer.get(firstPhoto);
                    assert.equal(stored.status(), 200);
                    assert.equal(
                        stored.headers()["content-type"],
                        "image/webp",
                    );
                    assert.match(
                        stored.headers()["cache-control"],
                        /private, no-store/,
                    );
                    const image = await sharp(await stored.body()).metadata();
                    assert.deepEqual(
                        [
                            image.width,
                            image.height,
                            image.orientation,
                            image.exif,
                        ],
                        [256, 256, undefined, undefined],
                    );
                    assert.equal((await admin.get(firstPhoto)).status(), 404);
                    assert.equal(
                        (await fetch(origin + firstPhoto)).status,
                        401,
                    );
                    assert.equal(
                        (
                            await buyer.page.request.delete(
                                origin + photoPath,
                                {
                                    headers: {
                                        origin: "https://example.invalid",
                                        "x-profile-owner": buyer.id,
                                    },
                                },
                            )
                        ).status(),
                        403,
                    );
                    assert.equal(
                        (
                            await admin.page.request.delete(
                                origin + photoPath,
                                {
                                    headers: {
                                        origin,
                                        "x-profile-owner": buyer.id,
                                    },
                                },
                            )
                        ).status(),
                        409,
                    );
                    assert.equal(
                        (
                            await buyer.page.request.put(origin + photoPath, {
                                headers: {
                                    origin,
                                    "x-profile-owner": buyer.id,
                                },
                                data: Buffer.alloc(5 * 1024 * 1024 + 1),
                            })
                        ).status(),
                        413,
                    );
                    await buyer.page.reload();
                    await buyer.page
                        .getByRole("img", { name: "Your profile photo" })
                        .waitFor();
                    const storefront = await buyer.page.context().newPage();
                    storefront.setDefaultTimeout(10000);
                    await storefront.goto(origin);
                    const headerPhoto = storefront.locator(".account-link img");
                    await headerPhoto.waitFor();
                    assert.equal(
                        await headerPhoto.evaluate(
                            (element) => (element as HTMLImageElement).src,
                        ),
                        origin + firstPhoto,
                    );
                    const replacement = await savePhoto("#d4af37");
                    assert.notEqual(replacement, firstPhoto);
                    assert.equal((await buyer.get(firstPhoto)).status(), 404);
                    await storefront.reload();
                    await headerPhoto.waitFor();
                    assert.equal(
                        await headerPhoto.evaluate(
                            (element) => (element as HTMLImageElement).src,
                        ),
                        origin + replacement,
                    );
                    await buyer.page
                        .getByRole("button", { name: "Remove photo" })
                        .click();
                    await buyer.page
                        .getByRole("status")
                        .filter({ hasText: "Profile photo removed." })
                        .waitFor();
                    await storefront.reload();
                    await storefront
                        .getByRole("link", { name: /^Your account, / })
                        .waitFor();
                    assert.equal(
                        await storefront.locator(".account-link img").count(),
                        0,
                    );
                    await storefront.close();
                    assert.equal((await buyer.get(replacement)).status(), 404);
                    console.log(
                        "PASS private profile photo upload, replacement, header display, and removal",
                    );

                    await buyer.page
                        .getByRole("link", {
                            name: "Manage contact preferences",
                        })
                        .click();
                    await buyer.page
                        .getByLabel("Order updates", { exact: true })
                        .check();
                    await buyer.page
                        .getByRole("button", {
                            name: "Save contact preferences",
                        })
                        .click();
                    await buyer.page
                        .getByRole("status")
                        .filter({ hasText: "Contact preferences saved." })
                        .waitFor();
                    await buyer.page.reload();
                    assert.equal(
                        await buyer.page
                            .getByLabel("Order updates", { exact: true })
                            .isChecked(),
                        true,
                    );
                    assert.equal(
                        await buyer.page
                            .getByLabel("Shipment and delivery updates")
                            .isChecked(),
                        false,
                    );
                    const preference = {
                        ownerId: buyer.id,
                        revision: 0,
                        orderEmail: true,
                        shipmentEmail: false,
                    };
                    const replay = await buyer.post(
                        "/api/account/contact",
                        preference,
                    );
                    assert.equal(replay.status(), 200);
                    assert.equal((await replay.json()).revision, 1);
                    assert.equal(
                        (
                            await admin.post("/api/account/contact", preference)
                        ).status(),
                        403,
                    );
                    assert.equal(
                        (
                            await buyer.post("/api/account/contact", {
                                ...preference,
                                shipmentEmail: true,
                            })
                        ).status(),
                        409,
                    );
                    assert.equal(
                        (
                            await buyer.post(
                                "/api/account/contact",
                                preference,
                                "https://foreign.invalid",
                            )
                        ).status(),
                        403,
                    );
                    console.log(
                        "PASS account contact preferences persist and reject cross-account and stale writes",
                    );

                    const personal = randomUUID();
                    const shipping = randomUUID();
                    const billing = randomUUID();
                    const foreignDestination = randomUUID();
                    assert.equal(
                        (
                            await buyer.post("/api/account/addresses", {
                                action: "create",
                                ownerId: buyer.id,
                                id: personal,
                                address: {
                                    ...address,
                                    line1: "Private personal address",
                                    defaultShipping: true,
                                    defaultBilling: true,
                                },
                            })
                        ).status(),
                        200,
                    );
                    assert.equal(
                        (
                            await buyer.post("/api/cart", {
                                action: "replace",
                                ownerId: buyer.id,
                                revision: 0,
                                catalogMode: "demo",
                                items: [
                                    { id: "safety-glasses", quantity: 2 },
                                    { id: "copy-paper", quantity: 1 },
                                ],
                            })
                        ).status(),
                        200,
                    );
                    assert.equal(
                        (
                            await buyer.post(
                                `/api/account/shopping?organization=${organization}`,
                                {
                                    action: "request",
                                    id: randomUUID(),
                                    revision: 1,
                                    expectedSubtotalCents: 7389,
                                    note: "Fixture quote",
                                },
                            )
                        ).status(),
                        200,
                    );
                    const reviewPath = `/api/checkout/review?organization=${organization}`;
                    const review = (
                        addressId: string,
                        addressRevision: number,
                        billId: string,
                        billRevision = 1,
                        path = reviewPath,
                    ) =>
                        buyer.post(path, {
                            addressId,
                            addressRevision,
                            billingAddress: {
                                id: billId,
                                revision: billRevision,
                            },
                            cartRevision: 1,
                            expectedSubtotalCents: 7389,
                        });
                    const confirm = (reviewToken: string) =>
                        buyer.post("/api/checkout/confirm", { reviewToken });
                    const beforePolicy = await review(personal, 1, personal);
                    assert.equal(beforePolicy.status(), 200);
                    const api = `/api/organizations/${organization}/destinations`;
                    const page = `/account/organizations/${organization}/purchasing/destinations`;
                    const policy = {
                        action: "policy",
                        revision: 0,
                        required: true,
                    };
                    assert.equal((await buyer.post(api, policy)).status(), 403);
                    assert.equal((await other.post(api, policy)).status(), 403);
                    assert.equal((await admin.post(api, policy)).status(), 409);
                    const ship = {
                        action: "save",
                        id: shipping,
                        revision: 0,
                        address: { ...address, label: "Warehouse" },
                        shipping: true,
                        billing: false,
                        active: true,
                    };
                    const bill = {
                        ...ship,
                        id: billing,
                        address: {
                            ...address,
                            label: "Accounts payable",
                            line1: "200 Billing Way",
                        },
                        shipping: false,
                        billing: true,
                    };
                    assert.equal((await admin.post(api, ship)).status(), 200);
                    assert.equal((await admin.post(api, bill)).status(), 200);
                    assert.equal(
                        (
                            await other.post(
                                `/api/organizations/${foreign}/destinations`,
                                { ...ship, id: foreignDestination },
                            )
                        ).status(),
                        200,
                    );
                    assert.equal(
                        (
                            await admin.post(api, {
                                ...ship,
                                id: foreignDestination,
                                revision: 1,
                            })
                        ).status(),
                        409,
                    );
                    await admin.page.goto(origin + page);
                    await admin.page
                        .getByLabel("Require approved destinations at checkout")
                        .check();
                    const [enabled] = await Promise.all([
                        admin.page.waitForResponse(
                            (response) =>
                                response.url().endsWith("/destinations") &&
                                response.request().method() === "POST",
                        ),
                        admin.page
                            .getByRole("button", {
                                name: "Save destination policy",
                            })
                            .click(),
                    ]);
                    assert.equal(enabled.status(), 200);

                    assert.equal(
                        (
                            await confirm(
                                (await beforePolicy.json()).reviewToken,
                            )
                        ).status(),
                        409,
                    );
                    assert.equal(
                        (await review(personal, 1, personal)).status(),
                        409,
                    );
                    assert.equal(
                        (await review(shipping, 1, shipping)).status(),
                        409,
                    );
                    assert.equal(
                        (await review(foreignDestination, 1, billing)).status(),
                        409,
                    );
                    assert.equal(
                        (
                            await review(
                                personal,
                                1,
                                personal,
                                1,
                                "/api/checkout/review?organization=public",
                            )
                        ).status(),
                        200,
                    );
                    const stale = await review(shipping, 1, billing);
                    assert.equal(stale.status(), 200, await stale.text());
                    assert.equal(
                        (
                            await admin.post(api, {
                                ...bill,
                                revision: 1,
                                active: false,
                            })
                        ).status(),
                        200,
                    );
                    assert.equal(
                        (
                            await confirm((await stale.json()).reviewToken)
                        ).status(),
                        409,
                    );
                    assert.equal(
                        (await review(shipping, 1, billing, 2)).status(),
                        409,
                    );
                    assert.equal(
                        (
                            await admin.post(api, {
                                ...bill,
                                revision: 2,
                                address: {
                                    ...bill.address,
                                    line1: "300 Billing Way",
                                },
                            })
                        ).status(),
                        200,
                    );
                    await buyer.page.goto(
                        origin + `/checkout?organization=${organization}`,
                    );
                    assert.match(
                        await buyer.page
                            .getByLabel("Approved shipping destination")
                            .innerText(),
                        /Warehouse/,
                    );
                    assert.match(
                        await buyer.page
                            .getByLabel("Approved billing destination")
                            .innerText(),
                        /300 Billing Way/,
                    );
                    assert.doesNotMatch(
                        await buyer.page
                            .getByLabel("Approved billing destination")
                            .innerText(),
                        /Same as shipping|Private personal/,
                    );
                    await buyer.page
                        .getByRole("button", { name: "Review order" })
                        .click();
                    await buyer.page
                        .getByRole("button", { name: "Confirm sandbox order" })
                        .click();
                    await buyer.page
                        .getByRole("heading", {
                            name: "Sandbox order confirmed",
                        })
                        .waitFor();
                    const receiptLink = buyer.page.getByRole("link", {
                        name: "Download sandbox receipt",
                    });
                    const receiptPath = await receiptLink.getAttribute("href");
                    assert.ok(receiptPath);
                    const orderId = receiptPath.split("/").at(-2)!;
                    const [download] = await Promise.all([
                        buyer.page.waitForEvent("download"),
                        receiptLink.click(),
                    ]);
                    assert.equal(
                        download.suggestedFilename(),
                        `aviate-sandbox-receipt-${orderId}.html`,
                    );
                    assert.equal(await download.failure(), null);
                    const {
                        rows: [order],
                    } = await db.query(
                        "SELECT shipping_snapshot,billing_snapshot FROM sandbox_order_details WHERE order_id=$1",
                        [orderId],
                    );
                    assert.equal(
                        order.shipping_snapshot.line1,
                        "100 Shipping Way",
                    );
                    assert.equal(
                        order.billing_snapshot.line1,
                        "300 Billing Way",
                    );
                    console.log(
                        "PASS approved organization destinations are enforced at review and confirmation",
                    );

                    const receipt = await buyer.get(receiptPath);
                    assert.equal(receipt.status(), 200);
                    assert.match(
                        receipt.headers()["content-disposition"],
                        /^attachment;/,
                    );
                    assert.match(
                        receipt.headers()["cache-control"],
                        /no-store/,
                    );
                    const html = await receipt.text();
                    assert.match(
                        html,
                        /Sandbox order receipt[\s\S]*No payment was collected/,
                    );
                    assert.match(html, /Merchandise subtotal \$73\.89 USD/);
                    assert.doesNotMatch(
                        html,
                        /Private dock instructions|Billing Way/,
                    );
                    assert.equal((await admin.get(receiptPath)).status(), 404);
                    assert.equal(
                        (await fetch(origin + receiptPath)).status,
                        401,
                    );
                    assert.equal(
                        (
                            await buyer.get(
                                "/api/account/orders/not-an-id/receipt",
                            )
                        ).status(),
                        404,
                    );
                    console.log(
                        "PASS receipt download uses the saved order and denies other accounts",
                    );

                    await db.query(
                        `INSERT INTO sandbox_fulfillment_packages(id,order_id,supplier,request_hash,carrier,tracking_number,shipped_by,delivered_by,delivered_at)
                              VALUES (gen_random_uuid(),$1,'Grainger','fixture','Fixture Carrier','OPEN-TRACK', $2,NULL,NULL),
                              (gen_random_uuid(),$1,'Grainger','fixture','Fixture Carrier','DELIVERED-TRACK',$2,$2,now())`,
                        [orderId, admin.id],
                    );
                    await db.query(
                        `INSERT INTO sandbox_fulfillment_events(order_id,supplier,event_id,request_hash,actor_id,status,carrier,tracking_number)
                              VALUES ($1,'Staples',gen_random_uuid(),'fixture',$2,'shipped','Fixture Carrier','LEGACY-TRACK')`,
                        [orderId, admin.id],
                    );
                    await buyer.page.goto(origin + "/account");
                    assert.equal(
                        await buyer.page.evaluate(
                            () =>
                                document.documentElement.scrollWidth <=
                                window.innerWidth,
                        ),
                        true,
                    );
                    await buyer.page
                        .getByRole("link", { name: /Order [A-F0-9]{8}/ })
                        .waitFor();
                    await buyer.page
                        .getByRole("link", { name: "Grainger · OPEN-TRACK" })
                        .waitFor();
                    await buyer.page
                        .getByRole("link", { name: "Staples · LEGACY-TRACK" })
                        .waitFor();
                    assert.equal(
                        await buyer.page
                            .getByText("DELIVERED-TRACK", { exact: false })
                            .count(),
                        0,
                    );
                    await buyer.page
                        .getByRole("link", { name: /Quote .* Version 1/ })
                        .click();
                    await buyer.page
                        .getByRole("heading", { name: /Quote .* Version 1/ })
                        .waitFor();
                    assert.doesNotMatch(
                        await (await admin.get("/account")).text(),
                        /OPEN-TRACK|LEGACY-TRACK/,
                    );
                    console.log(
                        "PASS personalized overview shows owned orders, open packages, legacy shipments and active quotes",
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
