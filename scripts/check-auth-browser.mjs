import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parseEnv } from "node:util";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { Pool } from "pg";
import { chromium } from "playwright";
import { totp } from "./lib/totp.mjs";

const env = parseEnv(
    await readFile(new URL("../.env", import.meta.url), "utf8"),
);
const local = parseEnv(
    await readFile(new URL("../.env.local", import.meta.url), "utf8"),
);
const app = new URL(env.APP_ORIGIN);
const issuer = new URL(env.KEYCLOAK_ISSUER);
const dbUrl = new URL(local.DATABASE_URL);
const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);

assert.ok(
    [app, issuer, dbUrl].every((url) => loopback.has(url.hostname)),
    "Use the loopback development stack",
);
assert.equal(app.protocol, "http:");
assert.equal(issuer.protocol, "http:");
assert.equal(issuer.pathname, "/realms/aviate-supply");
assert.ok(
    env.KEYCLOAK_ADMIN_USERNAME && env.KEYCLOAK_ADMIN_PASSWORD,
    "Run npm run auth:setup first",
);

const adminBase = issuer.origin + "/admin/realms/aviate-supply";
const tag = randomUUID();
const fixtures = [];
const pool = new Pool({
    connectionString: dbUrl.href,
    connectionTimeoutMillis: 3000,
});

let browser;
let token;
let stage = "local stack readiness";

async function providerToken() {
    const response = await fetch(
        issuer.origin + "/realms/master/protocol/openid-connect/token",
        {
            method: "POST",
            body: new URLSearchParams({
                grant_type: "password",
                client_id: "admin-cli",
                username: env.KEYCLOAK_ADMIN_USERNAME,
                password: env.KEYCLOAK_ADMIN_PASSWORD,
            }),
            redirect: "error",
            signal: AbortSignal.timeout(12000),
        },
    );
    assert.equal(response.status, 200, "Local bootstrap admin session");
    return (await response.json()).access_token;
}

async function admin(endpoint, method = "GET", body) {
    const request = () =>
        fetch(adminBase + endpoint, {
            method,
            headers: {
                Authorization: "Bearer " + token,
                "Content-Type": "application/json",
            },
            body: body ? JSON.stringify(body) : undefined,
            redirect: "error",
            signal: AbortSignal.timeout(12000),
        });

    let response = await request();
    if (response.status === 401) {
        token = await providerToken();
        response = await request();
    }

    return response;
}

async function fixture(label, role) {
    const username =
        "aviate-browser-" + label.toLowerCase().slice(0, 8) + "-" + tag;
    const password = randomBytes(32).toString("base64url");
    const email = username + "@example.invalid";
    const created = await admin("/users", "POST", {
        username,
        email,
        emailVerified: true,
        enabled: true,
        firstName: "Browser",
        lastName: label,
        attributes: { aviate_test_fixture: [tag] },
        credentials: [{ type: "password", temporary: false, value: password }],
    });

    assert.equal(
        created.status,
        201,
        "Create temporary realm user: HTTP " + created.status,
    );

    const id = new URL(created.headers.get("location"), issuer.origin).pathname
        .split("/")
        .at(-1);
    assert.match(id, /^[a-f0-9-]{36}$/i);
    const user = { id, username, password, email, label };
    fixtures.push(user);

    if (role) {
        const clients = await admin("/clients?clientId=aviate-supply-web");
        assert.equal(clients.status, 200);
        const client = (await clients.json()).find(
            (item) => item.clientId === "aviate-supply-web",
        );
        assert.ok(client);
        const found = await admin("/clients/" + client.id + "/roles/" + role);
        assert.equal(found.status, 200);
        const mapped = await admin(
            "/users/" + id + "/role-mappings/clients/" + client.id,
            "POST",
            [await found.json()],
        );
        assert.equal(mapped.status, 204);
    }

    return user;
}

async function heading(page, name) {
    await page
        .getByRole("heading", { name, exact: true })
        .waitFor({ state: "visible" });
}

async function signedIn(context) {
    const response = await context.request.get(
        new URL("/api/auth/session", app).href,
    );
    assert.equal(
        response.status(),
        200,
        "Session endpoint HTTP " + response.status(),
    );
    return (await response.json()).authenticated;
}

async function passwordStep(page, context, user) {
    await page.goto(new URL("/account", app).href);
    assert.equal(new URL(page.url()).pathname, "/sign-in");
    const consent = page.getByRole("button", {
        name: "Continue to secure sign-in",
    });
    await consent.focus();
    assert.ok(await consent.evaluate((el) => document.activeElement === el));
    await consent.press("Enter");
    await page.locator("#username").waitFor({ state: "visible" });
    assert.equal(new URL(page.url()).origin, issuer.origin);
    const styles = await page.locator('link[href*="/css/aviate.css"]').count();
    assert.ok(styles > 0, "Custom sign-in stylesheet");
    await page.locator("#username").fill(user.username);
    await page.locator("#password").fill(user.password);
    await page.locator("#kc-login").click();
    await page
        .locator("#kc-totp-settings-form, #kc-otp-login-form")
        .waitFor({ state: "visible" });
    assert.equal(
        await signedIn(context),
        false,
        "Password alone must not establish an Aviate session",
    );
}

async function currentCode(seed, previousStep = -1) {
    const now = Date.now();
    const step = Math.floor(now / 30000);
    const nextStep = (step + 1) * 30000;
    if (step === previousStep || nextStep - now < 2000)
        await delay(nextStep - now + 250);
    const time = Date.now();
    return {
        value: totp(seed, time, 6, "utf8"),
        step: Math.floor(time / 30000),
    };
}

async function enroll(page, user, rejectOne) {
    const form = page.locator("#kc-totp-settings-form");
    await heading(page, "Set up Microsoft Authenticator");
    await page.locator("#kc-totp-secret-qr-code").waitFor({ state: "visible" });
    const seed = await form.locator('input[name="totpSecret"]').inputValue();
    assert.ok(seed.length > 10, "Fixture enrollment seed");
    const code = form.locator('input[name="totp"]');
    const device = form.locator('input[name="userLabel"]');
    const submit = form
        .locator('input[type="submit"], button[type="submit"]')
        .first();

    if (rejectOne) {
        await code.fill(
            ((Number((await currentCode(seed)).value) + 1) % 1000000)
                .toString()
                .padStart(6, "0"),
        );
        await device.fill("Temporary browser fixture");
        await submit.click();
        await form.waitFor({ state: "visible" });
        assert.equal(await signedIn(page.context()), false);
    }

    const enrolledCode = await currentCode(seed);
    await code.fill(enrolledCode.value);
    await device.fill("Temporary browser fixture");
    user.lastStep = enrolledCode.step;
    await submit.click();
    await page.waitForURL(
        (url) => url.origin === app.origin && url.pathname === "/account",
    );
    await heading(page, "Welcome, Browser " + user.label + ".");
    assert.equal(await signedIn(page.context()), true);
    const session = (await page.context().cookies(app.origin)).find(
        (cookie) => cookie.name === "aviate-session",
    );
    assert.ok(
        session?.httpOnly && session.sameSite === "Lax",
        "App session cookie attributes",
    );
    return seed;
}

async function logout(page) {
    await page.goto(new URL("/account", app).href);
    await page.getByRole("button", { name: "Sign out", exact: true }).click();

    if (new URL(page.url()).origin === issuer.origin) {
        const confirmation = page.locator("#kc-logout, #kc-logout-confirm");
        if (await confirmation.count()) {
            const control = confirmation.first();

            if (await control.evaluate((el) => el.tagName === "FORM")) {
                await control
                    .locator('input[type="submit"], button[type="submit"]')
                    .first()
                    .click();
            } else {
                await control.click();
            }
        } else {
            await page
                .getByRole("button", { name: /^(log out|sign out)$/i })
                .click();
        }
    }

    await page.waitForURL(
        (url) => url.origin === app.origin && url.pathname === "/signed-out",
    );
    assert.equal(
        new URL(page.url()).searchParams.has("provider"),
        false,
        "Provider logout completed",
    );
    assert.equal(await signedIn(page.context()), false);
    assert.ok(
        !(await page.context().cookies(app.origin)).some(
            (cookie) => cookie.name === "aviate-session",
        ),
    );
    await page.goto(new URL("/account", app).href);
    assert.equal(new URL(page.url()).pathname, "/sign-in");
}

try {
    const status = await fetch(new URL("/api/auth/session", app), {
        signal: AbortSignal.timeout(12000),
    });
    assert.equal(
        status.status,
        200,
        "Start the local application before running the browser check",
    );
    assert.equal(
        (await status.json()).configured,
        true,
        "Enable local Keycloak authentication",
    );
    await pool.query("SELECT 1 FROM auth_sessions LIMIT 0");

    token = await providerToken();
    stage = "launching Chromium";
    browser = await chromium.launch();
    stage = "fixture provisioning";

    const customer = await fixture("Customer");
    const operator = await fixture("Administrator", "platform-admin");
    const customerContext = await browser.newContext({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
    });
    const operatorContext = await browser.newContext({
        viewport: { width: 1440, height: 1000 },
    });
    const customerPage = await customerContext.newPage();
    const operatorPage = await operatorContext.newPage();

    for (const page of [customerPage, operatorPage])
        page.setDefaultTimeout(12000);

    stage = "customer first sign-in and TOTP";

    await passwordStep(customerPage, customerContext, customer);
    await enroll(customerPage, customer, true);
    assert.equal(
        await customerPage
            .getByRole("link", { name: "Staff workspace", exact: true })
            .count(),
        0,
    );

    stage = "customer role boundaries";

    await customerPage
        .getByRole("link", { name: "Manage contact preferences", exact: true })
        .click();
    await heading(customerPage, "Contact preferences");
    await customerPage.goto(new URL("/admin", app).href);
    await heading(customerPage, "Staff access required");
    await customerPage.goto(new URL("/admin/organizations", app).href);
    await heading(customerPage, "Organization access required");
    await customerPage.goto(new URL("/admin/platform-status", app).href);
    await heading(customerPage, "404");
    await customerPage.goto(new URL("/admin/analytics", app).href);
    await heading(customerPage, "404");
    await logout(customerPage);

    console.log(
        "PASS mobile viewport: customer enrolls MFA, wrong code fails, staff routes deny access, and sign-out closes the session",
    );
    stage = "platform administrator first sign-in and TOTP";

    await passwordStep(operatorPage, operatorContext, operator);
    const seed = await enroll(operatorPage, operator, false);

    stage = "platform administrator role boundaries";

    await operatorPage
        .getByRole("link", { name: "Staff workspace", exact: true })
        .click();
    await heading(operatorPage, "Ready for the work ahead.");
    await operatorPage
        .getByRole("link", { name: "Analytics", exact: true })
        .click();
    await heading(operatorPage, "Analytics");
    await operatorPage
        .getByRole("heading", { name: "Financial performance", exact: true })
        .waitFor();
    assert.equal(await signedIn(operatorContext), true);
    console.log(
        "PASS signed-in administrator opens Analytics without another login",
    );
    await operatorPage
        .getByRole("link", { name: "Platform status", exact: true })
        .click();
    await heading(operatorPage, "Platform status");
    for (const service of ["PostgreSQL", "Keycloak"]) {
        await operatorPage
            .getByRole("row", { name: `${service} Available`, exact: true })
            .waitFor({ state: "visible" });
    }
    await operatorPage
        .getByRole("rowheader", { name: "Redis", exact: true })
        .waitFor({ state: "visible" });
    await operatorPage
        .getByRole("link", { name: "Workspace overview", exact: true })
        .click();
    await operatorPage
        .getByRole("link", { name: "View organizations", exact: true })
        .click();
    await heading(operatorPage, "Organizations");
    await heading(operatorPage, "Create an organization");
    await logout(operatorPage);

    console.log(
        "PASS desktop viewport: administrator enrolls MFA, sees platform status and organization controls, and signs out",
    );
    stage = "administrator repeat login with OTP";

    await passwordStep(operatorPage, operatorContext, operator);
    const challenge = operatorPage.locator("#kc-otp-login-form");
    await challenge.waitFor({ state: "visible" });
    const challengeCode = challenge.locator('input[name="otp"]');
    await challengeCode.fill(
        (await currentCode(seed, operator.lastStep)).value,
    );
    await challenge
        .locator('input[type="submit"], button[type="submit"]')
        .first()
        .click();
    await operatorPage.waitForURL(
        (url) => url.origin === app.origin && url.pathname === "/account",
    );

    assert.equal(await signedIn(operatorContext), true);
    stage = "provider-initiated logout";

    const providerLogout = await admin(
        "/users/" + operator.id + "/logout",
        "POST",
    );
    assert.equal(
        providerLogout.status,
        204,
        "Administrative logout HTTP " + providerLogout.status,
    );

    let revoked = false;

    for (let i = 0; i < 30; i++) {
        if (!(await signedIn(operatorContext))) {
            revoked = true;
            break;
        }
        await delay(200);
    }

    assert.ok(revoked, "Provider logout must revoke the browser session");
    await operatorPage.goto(new URL("/admin", app).href);
    await operatorPage.waitForURL(
        (url) => url.origin === app.origin && url.pathname === "/sign-in",
    );
    await operatorPage
        .getByRole("button", { name: "Continue to secure sign-in" })
        .waitFor({ state: "visible" });

    console.log(
        "PASS repeat sign-in requires a fresh OTP, and provider logout revokes the active browser session",
    );
} catch (error) {
    console.error("Browser check failed during " + stage + ": " + error.name);
    const first = String(error.message).split(/\r?\n/)[0];
    console.error(first.replace(/https?:\/\/\S+/g, "[local URL]"));
    process.exitCode = 1;
} finally {
    const cleanup = await Promise.allSettled([
        browser?.close(),
        ...fixtures.map(async (user) => {
            const found = await admin("/users/" + user.id);
            assert.equal(found.status, 200);
            const record = await found.json();

            assert.equal(record.username, user.username);
            assert.equal(record.email, user.email);

            if (record.attributes?.aviate_test_fixture) {
                assert.equal(record.attributes.aviate_test_fixture[0], tag);
            }
            assert.equal(
                (await admin("/users/" + user.id, "DELETE")).status,
                204,
            );

            const client = await pool.connect();
            const identity = [issuer.href, user.id, user.email];

            try {
                await client.query("BEGIN");
                await client.query(
                    "DELETE FROM auth_sessions WHERE user_id IN (SELECT id FROM app_users WHERE issuer=$1 AND subject=$2 AND email=$3)",
                    identity,
                );
                await client.query(
                    "DELETE FROM app_users WHERE issuer=$1 AND subject=$2 AND email=$3",
                    identity,
                );
                await client.query("COMMIT");
            } catch (error) {
                await client.query("ROLLBACK");
                throw error;
            } finally {
                client.release();
            }
        }),
    ]);

    await pool.end();
    if (cleanup.some((result) => result.status === "rejected")) {
        console.error(
            "Browser or fixture cleanup failed. Check the disposable browser accounts before retrying.",
        );
        process.exitCode = 1;
    } else if (fixtures.length) {
        console.log("Removed temporary Keycloak and Aviate accounts");
    }
}
