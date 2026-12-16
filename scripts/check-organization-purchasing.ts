import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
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
const issuer = "http://127.0.0.1:1/realms/purchasing-fixture";
const secret = randomBytes(32).toString("base64url");
const clientSecret = randomBytes(24).toString("base64url");
const clientId = "purchasing-fixture";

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
            "INSERT INTO organizations(id,name,kind) VALUES ($1,'Purchasing fixture','buyer'),($2,'Foreign fixture','buyer')",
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
                        const post = (
                            path: string,
                            data: unknown,
                            requestOrigin = origin,
                        ) =>
                            context.request.post(origin + path, {
                                headers: { origin: requestOrigin },
                                data,
                            });
                        return { id, page, post };
                    }
                    const admin = await fixture(
                        "organization-admin-fixture",
                        "organization-admin",
                    );
                    const approver = await fixture(
                        "approver-fixture",
                        "approver",
                    );
                    const buyer = await fixture(
                        "buyer-fixture",
                        "buyer",
                        organization,
                        true,
                    );
                    const outsider = await fixture(
                        "foreign-admin-fixture",
                        "organization-admin",
                        foreign,
                    );
                    const path = `/account/organizations/${organization}/purchasing`;
                    const api = `/api/organizations/${organization}/purchasing`;
                    const addressId = randomUUID();

                    assert.equal(
                        (
                            await buyer.post("/api/account/addresses", {
                                action: "create",
                                ownerId: buyer.id,
                                id: addressId,
                                address: {
                                    label: "Shipping",
                                    recipient: "Buyer fixture",
                                    company: "",
                                    line1: "100 Fixture Street",
                                    line2: "",
                                    city: "Sacramento",
                                    region: "CA",
                                    postalCode: "95814",
                                    country: "US",
                                    phone: "",
                                    instructions: "",
                                    defaultShipping: true,
                                    defaultBilling: true,
                                },
                            })
                        ).status(),
                        200,
                    );
                    const replace = {
                        action: "replace",
                        ownerId: buyer.id,
                        revision: 0,
                        catalogMode: "demo",
                        items: [{ id: "safety-glasses", quantity: 2 }],
                    };
                    assert.equal(
                        (await buyer.post("/api/cart", replace)).status(),
                        200,
                    );
                    const reviewPath = `/api/checkout/review?organization=${organization}`;
                    const reviewBody = {
                        addressId,
                        addressRevision: 1,
                        cartRevision: 1,
                        expectedSubtotalCents: 2490,
                    };
                    const oldReview = await buyer.post(reviewPath, reviewBody);
                    assert.equal(oldReview.status(), 200);
                    assert.equal(
                        (
                            await buyer.post(api, {}, "https://foreign.invalid")
                        ).status(),
                        403,
                    );
                    assert.equal(
                        (
                            await outsider.post(api, {
                                action: "policy",
                                revision: 0,
                                limitCents: 10000,
                                approverId: approver.id,
                            })
                        ).status(),
                        403,
                    );

                    await admin.page.goto(origin + path);
                    await admin.page
                        .getByLabel("Per-requisition limit (USD)")
                        .fill("100");
                    await admin.page
                        .getByLabel("Designated approver")
                        .selectOption(approver.id);
                    await admin.page
                        .getByRole("button", { name: "Save purchasing policy" })
                        .click();
                    await admin.page
                        .getByRole("link", { name: "Back to business account" })
                        .waitFor();
                    await admin.page
                        .getByText(
                            "Add a department, location or cost center",
                            { exact: true },
                        )
                        .click();
                    await admin.page
                        .getByLabel("Code", { exact: true })
                        .fill("FAC");
                    await admin.page
                        .getByLabel("Name", { exact: true })
                        .fill("Facilities");
                    await admin.page
                        .getByRole("button", { name: "Add classification" })
                        .click();
                    await admin.page
                        .getByText("Department · FAC · Facilities", {
                            exact: true,
                        })
                        .waitFor();
                    assert.equal(
                        (await buyer.post(reviewPath, reviewBody)).status(),
                        409,
                    );
                    assert.equal(
                        (
                            await buyer.post("/api/checkout/confirm", {
                                reviewToken: (await oldReview.json())
                                    .reviewToken,
                            })
                        ).status(),
                        409,
                    );

                    await buyer.page.goto(origin + path);
                    await buyer.page
                        .getByLabel("Title", { exact: true })
                        .fill("Safety glasses for facilities");
                    await buyer.page
                        .getByLabel("Department")
                        .selectOption({ label: "FAC · Facilities" });
                    await buyer.page
                        .getByRole("button", { name: "Submit for approval" })
                        .click();
                    await buyer.page
                        .getByRole("heading", {
                            name: "Safety glasses for facilities · Version 1",
                        })
                        .waitFor();
                    assert.equal(
                        await buyer.page.evaluate(
                            () =>
                                document.documentElement.scrollWidth <=
                                window.innerWidth,
                        ),
                        true,
                    );
                    const request = new URL(buyer.page.url()).searchParams.get(
                        "request",
                    );
                    assert.ok(request);
                    assert.equal(
                        (
                            await buyer.post(api, {
                                action: "approve",
                                id: randomUUID(),
                                requisitionId: request,
                                note: "",
                            })
                        ).status(),
                        403,
                    );
                    assert.ok(
                        !(
                            await (
                                await outsider.page.goto(
                                    origin + `${path}?request=${request}`,
                                )
                            )?.text()
                        )?.includes("Safety glasses for facilities"),
                    );

                    await approver.page.goto(
                        origin + `${path}?request=${request}`,
                    );
                    await approver.page
                        .getByRole("button", { name: "Approve requisition" })
                        .waitFor();
                    const competing = await Promise.all(
                        [1, 2].map(() =>
                            approver.post(api, {
                                action: "approve",
                                id: randomUUID(),
                                requisitionId: request,
                                note: "Approved for the facilities team.",
                            }),
                        ),
                    );
                    assert.deepEqual(
                        competing.map((response) => response.status()).sort(),
                        [200, 409],
                    );
                    await buyer.page.reload();
                    await buyer.page
                        .getByRole("link", {
                            name: "Open organization checkout",
                        })
                        .waitFor();

                    const tokens = await Promise.all(
                        [1, 2].map(async () => {
                            const review = await buyer.post(
                                reviewPath,
                                reviewBody,
                            );
                            assert.equal(
                                review.status(),
                                200,
                                await review.text(),
                            );
                            return (await review.json()).reviewToken as string;
                        }),
                    );
                    const confirmed = await Promise.all(
                        tokens.map((reviewToken) =>
                            buyer.post("/api/checkout/confirm", {
                                reviewToken,
                            }),
                        ),
                    );
                    assert.deepEqual(
                        confirmed.map((result) => result.status()).sort(),
                        [201, 409],
                    );
                    const winner = confirmed.findIndex(
                        (result) => result.status() === 201,
                    );
                    assert.equal(
                        (
                            await buyer.post("/api/checkout/confirm", {
                                reviewToken: tokens[winner],
                            })
                        ).status(),
                        200,
                    );
                    await buyer.page.reload();
                    await buyer.page
                        .getByText(/Used for sandbox order/)
                        .waitFor();
                    assert.equal(
                        (
                            await db.query(
                                "SELECT order_id FROM organization_requisition_orders WHERE requisition_id=$1",
                                [request],
                            )
                        ).rowCount,
                        1,
                    );
                    console.log(
                        "PASS mobile requisition submission, organization isolation, competing approvals and one-time checkout from an approved request",
                    );
                    await admin.page
                        .getByRole("link", { name: "Open spend report" })
                        .click();
                    await admin.page
                        .getByRole("rowheader", { name: "FAC", exact: true })
                        .waitFor();
                    const download = await admin.page
                        .getByRole("link", { name: "Download CSV" })
                        .getAttribute("href");
                    assert.ok(download);
                    const exportUrl = origin + download;
                    const csv = await admin.page.request.get(exportUrl);
                    assert.equal(csv.status(), 200);
                    assert.match(
                        csv.headers()["content-disposition"],
                        /^attachment; filename=/,
                    );
                    assert.match(await csv.text(), /"FAC",1,2,24\.90/);
                    assert.equal(
                        (await buyer.page.request.get(exportUrl)).status(),
                        403,
                    );
                    assert.equal(
                        (await outsider.page.request.get(exportUrl)).status(),
                        403,
                    );
                    console.log(
                        "PASS organization spend report and scoped CSV export using recorded order lines",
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
