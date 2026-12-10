import assert from "node:assert/strict";
import { totp } from "./lib/totp.mjs";
import { readFile, cp } from "node:fs/promises";
import { parseEnv } from "node:util";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { Pool } from "pg";

const root = fileURLToPath(new URL("../", import.meta.url));
const docker = parseEnv(await readFile(path.join(root, ".env"), "utf8"));
const local = parseEnv(await readFile(path.join(root, ".env.local"), "utf8"));
const env = { ...docker, ...local };
const origin = new URL(env.APP_ORIGIN);
const issuer = new URL(env.KEYCLOAK_ISSUER);
const databaseUrl = new URL(env.DATABASE_URL);
const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);

assert.ok(
    origin.protocol === "http:" && loopback.has(origin.hostname),
    "This fixture test is restricted to local HTTP development",
);
assert.ok(
    issuer.protocol === "http:" && loopback.has(issuer.hostname),
    "Use the bundled local identity realm",
);
assert.ok(
    loopback.has(databaseUrl.hostname),
    "Fixture cleanup is restricted to the local commerce database",
);
assert.equal(
    env.AUTH_ENABLED,
    "true",
    "Configure local identity before testing",
);

const realmName = issuer.pathname.match(/^\/realms\/([^/]+)$/)?.[1];
assert.ok(realmName);
const provider = issuer.origin;
const adminBase = provider + "/admin/realms/" + realmName;
const pool = new Pool({
    connectionString: env.DATABASE_URL,
    connectionTimeoutMillis: 3000,
});

let child;
let closed;
let adminToken;
let fixtureId;

const fixtureOrganizationId = randomUUID();

let fixtureOrganizationCreated = false;
let fixtureOtpSecret;
let lastOtpStep = -1;

function fixtureCode(time = Date.now()) {
    return totp(fixtureOtpSecret, time, 6, "utf8");
}

const fixtureTag = randomUUID();
const username = "aviate-e2e-" + fixtureTag;
const password = randomBytes(32).toString("base64url");
const appCookies = new Map();
const providerCookies = new Map();

function cookies(response, jar) {
    for (const value of response.headers.getSetCookie()) {
        const pair = value.split(";")[0];
        const separator = pair.indexOf("=");

        if (separator < 0) continue;

        const name = pair.slice(0, separator);
        const content = pair.slice(separator + 1);

        if (/max-age=0(?:;|$)/i.test(value) || !content) jar.delete(name);
        else jar.set(name, content);
    }
}

async function browser(url, jar, options = {}) {
    const headers = new Headers(options.headers || {});

    if (jar.size) {
        headers.set(
            "cookie",
            [...jar].map(([key, value]) => key + "=" + value).join("; "),
        );
    }

    const response = await fetch(url, {
        ...options,
        headers,
        redirect: "manual",
        signal: AbortSignal.timeout(15000),
    });
    cookies(response, jar);
    return response;
}

async function admin(suffix, options = {}, retry = true) {
    const response = await fetch(adminBase + suffix, {
        ...options,
        headers: {
            authorization: "Bearer " + adminToken,
            "content-type": "application/json",
            ...options.headers,
        },
        signal: AbortSignal.timeout(15000),
    });

    if (response.status === 401 && retry) {
        const renewed = await fetch(
            provider + "/realms/master/protocol/openid-connect/token",
            {
                method: "POST",
                headers: {
                    "content-type": "application/x-www-form-urlencoded",
                },
                body: new URLSearchParams({
                    grant_type: "password",
                    client_id: "admin-cli",
                    username: docker.KEYCLOAK_ADMIN_USERNAME,
                    password: docker.KEYCLOAK_ADMIN_PASSWORD,
                }),
                signal: AbortSignal.timeout(10000),
            },
        );
        assert.equal(
            renewed.status,
            200,
            "Temporary test operator session must renew for cleanup",
        );
        adminToken = (await renewed.json()).access_token;
        return admin(suffix, options, false);
    }

    return response;
}

async function applicationReady() {
    try {
        const response = await fetch(new URL("/api/health", origin), {
            signal: AbortSignal.timeout(2000),
        });
        if (
            response.status === 200 &&
            (await response.json()).service === "aviate-supply"
        )
            return true;
        throw new Error(
            "The configured app origin is occupied by a different or unhealthy service; no process was stopped",
        );
    } catch (error) {
        if (error.message?.includes("occupied")) throw error;
        return false;
    }
}

async function startApplicationIfNeeded() {
    if (await applicationReady()) return;
    const standalone = path.join(root, ".next", "standalone");
    await cp(
        path.join(root, ".next", "static"),
        path.join(standalone, ".next", "static"),
        { recursive: true },
    );
    await cp(path.join(root, "public"), path.join(standalone, "public"), {
        recursive: true,
    });
    child = spawn(process.execPath, ["server.js"], {
        cwd: standalone,
        env: {
            ...process.env,
            ...local,
            HOSTNAME: "0.0.0.0",
            PORT: origin.port || "80",
        },
        stdio: "ignore",
    });
    closed = once(child, "close");
    let exited = false;

    closed.then(() => {
        exited = true;
    });

    for (let count = 0; count < 50; count++) {
        if (exited) throw new Error("Temporary app server could not start");
        if (await applicationReady()) return;
        await new Promise((resolve) => setTimeout(resolve, 200));
    }

    throw new Error("Temporary app server startup timed out");
}

async function followProvider(response) {
    for (let i = 0; i < 8 && [302, 303].includes(response.status); i++) {
        const next = new URL(response.headers.get("location"), provider);
        if (next.origin !== provider) return response;
        response = await browser(next, providerCookies);
    }

    return response;
}

async function submitOtp(html, code, enrollment = false) {
    const form = html.match(
        /<form\b[^>]*id="kc-(?:totp-settings|otp-login)-form"[^>]*>/,
    )?.[0];
    assert.ok(
        form,
        "Keycloak must require authenticator enrollment or verification",
    );
    const action = new URL(
        form.match(/action="([^"]+)"/)[1].replaceAll("&amp;", "&"),
        provider,
    );
    assert.equal(action.origin, provider);
    const data = new URLSearchParams({
        [enrollment ? "totp" : "otp"]: code,
        login: "Sign in",
    });

    if (enrollment) {
        data.set("totpSecret", fixtureOtpSecret);
        data.set("userLabel", "Temporary MFA verification fixture");
    }

    return followProvider(
        await browser(action, providerCookies, {
            method: "POST",
            headers: {
                origin: provider,
                "content-type": "application/x-www-form-urlencoded",
            },
            body: data,
        }),
    );
}

async function signIn(returnTo = "/account") {
    const begin = await browser(
        new URL("/api/auth/login", origin),
        appCookies,
        {
            method: "POST",
            headers: {
                origin: origin.origin,
                "content-type": "application/x-www-form-urlencoded",
            },
            body: new URLSearchParams({ returnTo, theme: "dark" }),
        },
    );
    assert.equal(
        begin.status,
        303,
        "Application must start the login transaction",
    );
    const login = new URL(begin.headers.get("location"));
    assert.equal(
        login.origin,
        provider,
        "Credentials must stay on the configured identity provider",
    );
    assert.ok(
        login.pathname.endsWith("/protocol/openid-connect/auth"),
        "The identity provider must be available",
    );
    const formPage = await browser(login, providerCookies);
    assert.equal(formPage.status, 200);
    const html = await formPage.text();
    assert.ok(
        html.includes("aviate.css") && html.includes("aviate-theme.js"),
        "The real Keycloak login must use the Aviate theme",
    );
    const stylesheet = [
        ...html.matchAll(/href="([^"]+aviate\.css[^"]*)"/g),
    ][0]?.[1]?.replaceAll("&amp;", "&");
    assert.ok(stylesheet);
    const cssUrl = new URL(stylesheet, provider);
    assert.equal(cssUrl.origin, provider);
    const css = await fetch(cssUrl);
    assert.equal(css.status, 200);
    assert.ok((await css.text()).includes("#d4af37"));
    const logo = await fetch(new URL("../img/Aviate_gold.png", cssUrl));
    assert.equal(
        logo.status,
        200,
        "The login theme must serve the supplied logo",
    );
    const form = html.match(/<form\b[^>]*id="kc-form-login"[^>]*>/)?.[0];
    const action = form
        ?.match(/action="([^"]+)"/)?.[1]
        ?.replaceAll("&amp;", "&");
    assert.ok(action, "The identity provider must render the credential form");
    const submit = new URL(action, provider);
    assert.equal(
        submit.origin,
        provider,
        "Never send test credentials to another origin",
    );

    let authenticated = await browser(submit, providerCookies, {
        method: "POST",
        headers: {
            origin: provider,
            "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
            username,
            password,
            credentialId: "",
            login: "Sign in",
        }),
    });
    authenticated = await followProvider(authenticated);
    assert.equal(
        authenticated.status,
        200,
        "Password alone must not finish authentication",
    );

    let mfaHtml = await authenticated.text();
    const beforeMfa = await browser(
        new URL("/api/auth/session", origin),
        appCookies,
    );
    assert.equal(
        (await beforeMfa.json()).authenticated,
        false,
        "Password alone must not create an app session",
    );

    if (!fixtureOtpSecret) {
        assert.ok(mfaHtml.includes("Set up Microsoft Authenticator"));
        assert.ok(mfaHtml.includes("Other account"));
        assert.ok(mfaHtml.includes("kc-totp-secret-qr-code"));
        fixtureOtpSecret = mfaHtml.match(
            /name="totpSecret"\s+value="([^"]+)"/,
        )?.[1];
        assert.ok(
            fixtureOtpSecret,
            "Enrollment must provide a private fixture seed",
        );

        const wrong = ((Number(fixtureCode()) + 1) % 1000000)
            .toString()
            .padStart(6, "0");
        const rejected = await submitOtp(mfaHtml, wrong, true);

        assert.equal(
            rejected.status,
            200,
            "An invalid enrollment code must be rejected",
        );

        mfaHtml = await rejected.text();
        authenticated = await submitOtp(mfaHtml, fixtureCode(), true);
        console.log(
            "PASS branded Microsoft Authenticator enrollment requires a valid code",
        );
    } else {
        const wrong = ((Number(fixtureCode()) + 1) % 1000000)
            .toString()
            .padStart(6, "0");
        let rejected = await submitOtp(mfaHtml, wrong);
        assert.equal(rejected.status, 200, "An incorrect OTP must be rejected");
        mfaHtml = await rejected.text();

        // Respect Keycloak quick-login protection while testing deliberate failures.
        await new Promise((resolve) => setTimeout(resolve, 1300));
        rejected = await submitOtp(mfaHtml, fixtureCode(Date.now() - 120000));
        assert.equal(rejected.status, 200, "An expired OTP must be rejected");

        mfaHtml = await rejected.text();
        const stillAnonymous = await browser(
            new URL("/api/auth/session", origin),
            appCookies,
        );
        assert.equal((await stillAnonymous.json()).authenticated, false);
        await new Promise((resolve) => setTimeout(resolve, 1300));

        // A code already consumed at enrollment must not be reused at a second login.
        const wait =
            lastOtpStep === Math.floor(Date.now() / 30000)
                ? 30000 - (Date.now() % 30000) + 200
                : 0;
        if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
        authenticated = await submitOtp(mfaHtml, fixtureCode());
        console.log(
            "PASS password-only, incorrect and expired OTP cannot create an Aviate session",
        );
    }

    lastOtpStep = Math.floor(Date.now() / 30000);
    assert.ok(
        [302, 303].includes(authenticated.status),
        "Valid MFA must complete authentication",
    );
    const callback = new URL(authenticated.headers.get("location"));
    assert.equal(callback.origin, origin.origin);
    assert.equal(callback.pathname, "/api/auth/callback");
    const result = await browser(callback, appCookies);

    assert.equal(result.status, 303);
    assert.equal(
        new URL(result.headers.get("location")).pathname,
        returnTo,
        "The callback must accept the signed identity",
    );

    const context = await browser(
        new URL("/api/auth/session", origin),
        appCookies,
    );
    assert.equal(
        (await context.json()).authenticated,
        true,
        "The server session must be active",
    );
}
try {
    const bootstrap = await fetch(
        provider + "/realms/master/protocol/openid-connect/token",
        {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                grant_type: "password",
                client_id: "admin-cli",
                username: docker.KEYCLOAK_ADMIN_USERNAME,
                password: docker.KEYCLOAK_ADMIN_PASSWORD,
            }),
        },
    );
    assert.equal(
        bootstrap.status,
        200,
        "Local bootstrap administration must be available",
    );
    adminToken = (await bootstrap.json()).access_token;

    const created = await admin("/users", {
        method: "POST",
        body: JSON.stringify({
            username,
            email: username + "@example.invalid",
            enabled: true,
            emailVerified: true,
            firstName: "Identity",
            lastName: "Fixture",
            attributes: { aviate_test_fixture: [fixtureTag] },
            credentials: [
                { type: "password", value: password, temporary: false },
            ],
        }),
    });

    assert.equal(
        created.status,
        201,
        "Create only the temporary local identity fixture",
    );
    const location = new URL(created.headers.get("location"));
    assert.equal(location.origin, provider);
    fixtureId = location.pathname.split("/").at(-1);
    assert.match(fixtureId, /^[a-f0-9-]{36}$/i);
    const clients = await admin(
        "/clients?clientId=" + encodeURIComponent(env.KEYCLOAK_CLIENT_ID),
    );
    const client = (await clients.json()).find(
        (item) => item.clientId === env.KEYCLOAK_CLIENT_ID,
    );
    assert.ok(client);
    assert.ok(
        client.attributes["backchannel.logout.url"],
        "Configure back-channel logout on the imported client",
    );
    const role = await admin("/clients/" + client.id + "/roles/buyer");
    assert.equal(role.status, 200);
    const mapped = await admin(
        "/users/" + fixtureId + "/role-mappings/clients/" + client.id,
        { method: "POST", body: JSON.stringify([await role.json()]) },
    );
    assert.equal(mapped.status, 204);
    await startApplicationIfNeeded();
    const warmup = await fetch(
        new URL("/api/auth/backchannel-logout", origin),
        {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: "logout_token=unapproved",
        },
    );
    assert.equal(
        warmup.status,
        400,
        "The logout endpoint must be ready and reject unsigned requests",
    );
    await signIn();
    const stored = await pool.query(
        "SELECT s.token_hash,s.roles FROM auth_sessions s JOIN app_users u ON u.id=s.user_id WHERE u.issuer=$1 AND u.subject=$2",
        [issuer.href.replace(/\/$/, ""), fixtureId],
    );
    assert.equal(stored.rowCount, 1);
    assert.equal(
        stored.rows[0].token_hash,
        createHash("sha256")
            .update(appCookies.get("aviate-session"))
            .digest("hex"),
    );
    assert.ok(
        stored.rows[0].roles.includes("buyer"),
        "The real provider must map application roles",
    );

    const memberships = await pool.query(
        "SELECT m.user_id FROM organization_memberships m JOIN app_users u ON u.id=m.user_id WHERE u.issuer=$1 AND u.subject=$2",
        [issuer.href.replace(/\/$/, ""), fixtureId],
    );

    assert.equal(memberships.rowCount, 0);
    console.log(
        "PASS real Keycloak sign-in, Aviate theme/logo, role mapping and durable server session",
    );

    for (const route of ["/admin", "/admin/organizations"]) {
        const denied = await browser(new URL(route, origin), appCookies);
        assert.equal(denied.status, 200);
        const deniedHtml = await denied.text();
        assert.ok(
            deniedHtml.includes(
                route === "/admin"
                    ? "Staff access required"
                    : "Organization access required",
            ),
        );
        assert.ok(
            !deniedHtml.includes(
                "Connected organizations and their current membership counts.",
            ),
        );
    }

    console.log(
        "PASS buyer cannot open staff workspace or organization directory",
    );
    async function cartRequest(input, requestOrigin = origin.origin) {
        return browser(new URL("/api/cart", origin), appCookies, {
            method: "POST",
            headers: {
                origin: requestOrigin,
                "content-type": "application/json",
            },
            body: JSON.stringify(input),
        });
    }
    const firstCartResponse = await browser(
        new URL("/api/cart", origin),
        appCookies,
    );
    assert.equal(firstCartResponse.status, 200);
    assert.equal(firstCartResponse.headers.get("cache-control"), "no-store");
    let fixtureCart = await firstCartResponse.json();
    assert.equal(
        fixtureCart.mode,
        "demo",
        "Durable cart test uses only the local demo catalog",
    );
    assert.deepEqual(fixtureCart.items, []);
    const cartReplace = {
        action: "replace",
        ownerId: fixtureCart.ownerId,
        catalogMode: fixtureCart.mode,
        revision: fixtureCart.revision,
        items: [{ id: "safety-glasses", quantity: 2 }],
    };
    assert.equal(
        (await cartRequest(cartReplace, "https://unapproved.invalid")).status,
        403,
    );
    assert.equal(
        (await cartRequest({ ...cartReplace, ownerId: randomUUID() })).status,
        403,
    );
    const savedCartResponse = await cartRequest(cartReplace);
    assert.equal(savedCartResponse.status, 200);
    fixtureCart = await savedCartResponse.json();
    assert.equal(fixtureCart.subtotalCents, 2490);
    assert.equal(
        (await cartRequest(cartReplace)).status,
        409,
        "Stale tab must not overwrite a newer cart",
    );
    const guestMerge = {
        action: "merge",
        ownerId: fixtureCart.ownerId,
        catalogMode: "demo",
        mergeId: randomUUID(),
        items: [{ id: "safety-glasses", quantity: 5 }],
    };
    const mergedResponse = await cartRequest(guestMerge);
    assert.equal(mergedResponse.status, 200);
    fixtureCart = await mergedResponse.json();
    assert.equal(fixtureCart.items[0].quantity, 5);
    const reducedResponse = await cartRequest({
        ...cartReplace,
        revision: fixtureCart.revision,
        items: [{ id: "safety-glasses", quantity: 1 }],
    });
    assert.equal(reducedResponse.status, 200);
    fixtureCart = await reducedResponse.json();
    const repeatedMerge = await cartRequest(guestMerge);
    assert.equal(repeatedMerge.status, 200);
    assert.equal(
        (await repeatedMerge.json()).items[0].quantity,
        1,
        "Merge replay must not restore an older quantity",
    );
    console.log(
        "PASS durable cart save, server prices, owner binding, stale-tab rejection and retry-safe guest merge",
    );
    async function addressRequest(input, requestOrigin = origin.origin) {
        return browser(new URL("/api/account/addresses", origin), appCookies, {
            method: "POST",
            headers: {
                origin: requestOrigin,
                "content-type": "application/json",
            },
            body: JSON.stringify(input),
        });
    }
    const initialAddresses = await browser(
        new URL("/api/account/addresses", origin),
        appCookies,
    );
    assert.equal(initialAddresses.status, 200);
    assert.equal(initialAddresses.headers.get("cache-control"), "no-store");
    const addressOwner = (await initialAddresses.json()).ownerId;
    const addressFields = {
        label: "Integration shipping",
        recipient: "Integration Fixture",
        company: "",
        line1: "123 Example Way",
        line2: "",
        city: "Example City",
        region: "WA",
        postalCode: "98101",
        country: "US",
        phone: "",
        instructions: "Synthetic test address",
        defaultShipping: true,
        defaultBilling: true,
    };
    const addressCreate = {
        action: "create",
        ownerId: addressOwner,
        id: randomUUID(),
        address: addressFields,
    };
    assert.equal(
        (await addressRequest(addressCreate, "https://unapproved.invalid"))
            .status,
        403,
    );
    assert.equal(
        (await addressRequest({ ...addressCreate, ownerId: randomUUID() }))
            .status,
        403,
    );
    assert.equal(
        (
            await addressRequest({
                ...addressCreate,
                address: { ...addressFields, postalCode: "bad" },
            })
        ).status,
        400,
    );
    const createdAddress = await addressRequest(addressCreate);
    assert.equal(createdAddress.status, 200);
    assert.equal((await createdAddress.json()).addresses.length, 1);
    const repeatedAddress = await addressRequest(addressCreate);
    assert.equal(repeatedAddress.status, 200);
    assert.equal((await repeatedAddress.json()).addresses.length, 1);
    const secondAddress = {
        ...addressCreate,
        id: randomUUID(),
        address: {
            ...addressFields,
            label: "Integration office",
            defaultBilling: false,
        },
    };
    const createdSecond = await addressRequest(secondAddress);
    assert.equal(createdSecond.status, 200);
    const savedAddresses = (await createdSecond.json()).addresses;
    assert.equal(
        savedAddresses.filter((address) => address.defaultShipping).length,
        1,
    );
    assert.equal(
        savedAddresses.filter((address) => address.defaultBilling).length,
        1,
    );
    assert.equal(
        (
            await addressRequest({
                ...addressCreate,
                action: "update",
                revision: 1,
            })
        ).status,
        409,
        "Changed defaults invalidate an older editor revision",
    );
    const removedAddress = await addressRequest({
        action: "delete",
        ownerId: addressOwner,
        id: secondAddress.id,
        revision: 1,
    });
    assert.equal(removedAddress.status, 200);
    const addressPage = await browser(
        new URL("/account/addresses", origin),
        appCookies,
    );
    assert.equal(addressPage.status, 200);
    assert.ok((await addressPage.text()).includes("Integration shipping"));
    console.log(
        "PASS account address creation, default selection, retry safety, stale-edit rejection, format validation and removal",
    );
    const loggedOut = await admin("/users/" + fixtureId + "/logout", {
        method: "POST",
    });
    assert.equal(loggedOut.status, 204);
    let revoked = false;

    for (let attempt = 0; attempt < 30; attempt++) {
        const response = await browser(
            new URL("/api/auth/session", origin),
            appCookies,
        );

        if (!(await response.json()).authenticated) {
            revoked = true;
            break;
        }

        await new Promise((resolve) => setTimeout(resolve, 200));
    }

    assert.ok(revoked, "Provider-initiated logout must revoke the app session");
    console.log(
        "PASS real Keycloak back-channel logout revokes the Aviate session",
    );
    const supportRole = await admin("/clients/" + client.id + "/roles/support");
    assert.equal(supportRole.status, 200);
    const supportMapping = await admin(
        "/users/" + fixtureId + "/role-mappings/clients/" + client.id,
        { method: "POST", body: JSON.stringify([await supportRole.json()]) },
    );
    assert.equal(supportMapping.status, 204);
    providerCookies.clear();
    await signIn();
    const restoredCartResponse = await browser(
        new URL("/api/cart", origin),
        appCookies,
    );
    assert.equal(restoredCartResponse.status, 200);
    const restoredCart = await restoredCartResponse.json();
    assert.equal(restoredCart.ownerId, fixtureCart.ownerId);
    assert.equal(restoredCart.items[0].quantity, 1);
    console.log(
        "PASS saved cart survives provider logout and a fresh MFA session",
    );
    const restoredAddresses = await browser(
        new URL("/api/account/addresses", origin),
        appCookies,
    );
    assert.equal(restoredAddresses.status, 200);
    const restoredAddressBook = await restoredAddresses.json();
    assert.equal(restoredAddressBook.ownerId, addressOwner);
    assert.equal(restoredAddressBook.addresses[0].id, addressCreate.id);
    console.log(
        "PASS saved address book survives provider logout and a fresh MFA session",
    );
    const workspace = await browser(new URL("/admin", origin), appCookies);
    assert.equal(workspace.status, 200);
    assert.ok((await workspace.text()).includes("View organizations"));

    const directory = await browser(
        new URL("/admin/organizations", origin),
        appCookies,
    );
    assert.equal(directory.status, 200);
    assert.ok(
        (await directory.text()).includes(
            "Connected organizations and their current membership counts.",
        ),
    );
    console.log(
        "PASS Keycloak support role opens staff workspace and database-backed organization directory",
    );

    const organizationInput = {
        action: "create",
        organizationId: fixtureOrganizationId,
        name: "Integration check " + fixtureTag,
        kind: "customer",
        email: username + "@example.invalid",
    };

    async function organizationRequest(input, requestOrigin = origin.origin) {
        return browser(
            new URL("/api/admin/organizations", origin),
            appCookies,
            {
                method: "POST",
                headers: {
                    origin: requestOrigin,
                    "content-type": "application/json",
                },
                body: JSON.stringify(input),
            },
        );
    }

    assert.equal(
        (await organizationRequest(organizationInput)).status,
        403,
        "Support cannot change organization accounts",
    );
    const platformRole = await admin(
        "/clients/" + client.id + "/roles/platform-admin",
    );
    assert.equal(platformRole.status, 200);
    assert.equal(
        (
            await admin(
                "/users/" + fixtureId + "/role-mappings/clients/" + client.id,
                {
                    method: "POST",
                    body: JSON.stringify([await platformRole.json()]),
                },
            )
        ).status,
        204,
    );
    assert.equal(
        (await admin("/users/" + fixtureId + "/logout", { method: "POST" }))
            .status,
        204,
    );
    providerCookies.clear();
    await signIn();
    assert.equal(
        (
            await organizationRequest(
                organizationInput,
                "https://unapproved.invalid",
            )
        ).status,
        403,
    );
    const createdOrganization = await organizationRequest(organizationInput);
    assert.equal(
        createdOrganization.status,
        200,
        "Platform admin can create organization",
    );
    fixtureOrganizationCreated = true;
    assert.equal(
        (await organizationRequest(organizationInput)).status,
        200,
        "Retry must not create a duplicate",
    );

    const membership = {
        organizationId: fixtureOrganizationId,
        email: username + "@example.invalid",
        role: "buyer",
    };

    assert.equal(
        (await organizationRequest({ ...membership, action: "grant" })).status,
        200,
    );
    assert.equal(
        (
            await organizationRequest({
                ...membership,
                action: "revoke",
                role: "organization-admin",
            })
        ).status,
        409,
        "Last administrator must remain",
    );
    assert.equal(
        (await organizationRequest({ ...membership, action: "revoke" })).status,
        200,
    );

    const managed = await browser(
        new URL("/admin/organizations/" + fixtureOrganizationId, origin),
        appCookies,
    );
    assert.equal(managed.status, 200);
    assert.ok((await managed.text()).includes("Recent changes"));

    const personal = await browser(
        new URL("/account/organizations/" + fixtureOrganizationId, origin),
        appCookies,
    );
    assert.equal(personal.status, 200);
    assert.ok(
        (await personal.text()).includes("Integration check " + fixtureTag),
    );

    const audits = await pool.query(
        "SELECT action FROM organization_audit_events WHERE organization_id=$1",
        [fixtureOrganizationId],
    );
    assert.equal(audits.rowCount, 3);
    console.log(
        "PASS MFA-authenticated platform admin can create organizations and manage audited roles; support, foreign origins and last-admin removal are blocked",
    );

    async function invitationRequest(
        path,
        input,
        requestOrigin = origin.origin,
    ) {
        return browser(new URL(path, origin), appCookies, {
            method: "POST",
            headers: {
                origin: requestOrigin,
                "content-type": "application/json",
            },
            body: JSON.stringify(input),
        });
    }

    const invitationDraft = {
        action: "create",
        organizationId: fixtureOrganizationId,
        email: username + "@example.invalid",
        role: "approver",
    };

    assert.equal(
        (
            await invitationRequest(
                "/api/admin/invitations",
                invitationDraft,
                "https://unapproved.invalid",
            )
        ).status,
        403,
    );
    const generated = await invitationRequest(
        "/api/admin/invitations",
        invitationDraft,
    );
    assert.equal(generated.status, 200);
    const invitation = await generated.json();
    const invitationUrl = new URL(invitation.url);
    assert.equal(invitationUrl.pathname, "/invite");
    assert.equal(invitationUrl.search, "");
    const privateToken = invitationUrl.hash.slice(1);

    const storedInvitation = await pool.query(
        "SELECT token_hash FROM organization_invitations WHERE id=$1",
        [invitation.id],
    );

    assert.ok(
        storedInvitation.rows[0].token_hash ===
            createHash("sha256").update(privateToken).digest("hex"),
        "Only a hash of the invitation token is stored",
    );
    const remembered = await invitationRequest("/api/invitations", {
        action: "remember",
        token: privateToken,
    });
    assert.equal(remembered.status, 200);
    assert.ok(
        remembered.headers
            .getSetCookie()
            .some(
                (value) =>
                    value.includes("HttpOnly") &&
                    value.includes("Path=/api/invitations"),
            ),
    );

    // Verify the pending invitation survives a complete password + MFA sign-in.
    assert.equal(
        (await admin("/users/" + fixtureId + "/logout", { method: "POST" }))
            .status,
        204,
    );
    providerCookies.clear();
    await signIn("/invite");
    const accepted = await invitationRequest("/api/invitations", {
        action: "accept",
    });
    assert.equal(accepted.status, 200);
    assert.equal((await accepted.json()).organizationId, fixtureOrganizationId);
    assert.equal(
        (
            await pool.query(
                "SELECT user_id FROM organization_memberships WHERE organization_id=$1 AND role='approver'",
                [fixtureOrganizationId],
            )
        ).rowCount,
        1,
    );
    await invitationRequest("/api/invitations", {
        action: "remember",
        token: privateToken,
    });
    const replay = await invitationRequest("/api/invitations", {
        action: "accept",
    });
    assert.equal(replay.status, 200);
    assert.equal((await replay.json()).alreadyAccepted, true);
    const revokedResponse = await invitationRequest("/api/admin/invitations", {
        ...invitationDraft,
        role: "buyer",
    });
    assert.equal(revokedResponse.status, 200);
    const revokedInvitation = await revokedResponse.json();
    assert.equal(
        (
            await invitationRequest("/api/admin/invitations", {
                action: "revoke",
                organizationId: fixtureOrganizationId,
                id: revokedInvitation.id,
            })
        ).status,
        200,
    );
    await invitationRequest("/api/invitations", {
        action: "remember",
        token: new URL(revokedInvitation.url).hash.slice(1),
    });
    assert.equal(
        (await invitationRequest("/api/invitations", { action: "accept" }))
            .status,
        409,
    );

    console.log(
        "PASS invitation hash storage, private handoff through MFA sign-in, verified acceptance, replay and revocation with real PostgreSQL",
    );

    const directMappings = await admin(
        "/users/" + fixtureId + "/role-mappings/clients/" + client.id,
    );
    assert.equal(directMappings.status, 200);
    const staffMappings = (await directMappings.json()).filter((role) =>
        ["platform-admin", "support"].includes(role.name),
    );
    assert.equal(
        (
            await admin(
                "/users/" + fixtureId + "/role-mappings/clients/" + client.id,
                { method: "DELETE", body: JSON.stringify(staffMappings) },
            )
        ).status,
        204,
    );
    assert.equal(
        (await admin("/users/" + fixtureId + "/logout", { method: "POST" }))
            .status,
        204,
    );
    providerCookies.clear();
    await signIn();
    const noStaff = await browser(new URL("/admin", origin), appCookies);
    assert.equal(noStaff.status, 200);
    assert.ok((await noStaff.text()).includes("Staff access required"));
    assert.equal(
        (await organizationRequest({ ...membership, action: "grant" })).status,
        403,
        "Delegation does not open staff APIs",
    );
    const scopedGrant = await invitationRequest(
        "/api/organizations/memberships",
        { ...membership, action: "grant" },
    );
    assert.equal(scopedGrant.status, 200);
    assert.equal(
        (
            await invitationRequest("/api/organizations/memberships", {
                ...membership,
                action: "grant",
                role: "organization-admin",
            })
        ).status,
        403,
    );
    assert.equal(
        (
            await invitationRequest("/api/organizations/memberships", {
                ...membership,
                action: "grant",
                organizationId: randomUUID(),
            })
        ).status,
        403,
    );
    const customerManagement = await browser(
        new URL("/account/organizations/" + fixtureOrganizationId, origin),
        appCookies,
    );
    const customerHtml = await customerManagement.text();
    assert.equal(customerManagement.status, 200);
    assert.ok(customerHtml.includes("Manage purchasing roles"));
    assert.ok(!customerHtml.includes('value="organization-admin"'));
    assert.equal(
        (
            await invitationRequest("/api/organizations/invitations", {
                ...invitationDraft,
                role: "organization-admin",
            })
        ).status,
        403,
    );
    const delegatedResponse = await invitationRequest(
        "/api/organizations/invitations",
        { ...invitationDraft, role: "buyer" },
    );
    assert.equal(delegatedResponse.status, 200);
    const delegatedInvite = await delegatedResponse.json();
    const delegatedStored = await pool.query(
        "SELECT delegated FROM organization_invitations WHERE id=$1",
        [delegatedInvite.id],
    );
    assert.equal(delegatedStored.rows[0].delegated, true);

    // Remove only this disposable fixture's authority to verify live-session checks.
    await pool.query(
        "DELETE FROM organization_memberships WHERE organization_id=$1 AND role='organization-admin' AND user_id IN (SELECT id FROM app_users WHERE issuer=$2 AND subject=$3)",
        [fixtureOrganizationId, issuer.href.replace(/\/$/, ""), fixtureId],
    );

    assert.equal(
        (
            await invitationRequest("/api/organizations/memberships", {
                ...membership,
                action: "grant",
            })
        ).status,
        403,
    );
    await invitationRequest("/api/invitations", {
        action: "remember",
        token: new URL(delegatedInvite.url).hash.slice(1),
    });
    assert.equal(
        (await invitationRequest("/api/invitations", { action: "accept" }))
            .status,
        409,
    );

    console.log(
        "PASS delegated MFA user can manage buyer/approver access only in their own organization; staff APIs, administrator grants, cross-organization access and stale authority are blocked",
    );

    const end = await browser(new URL("/api/auth/logout", origin), appCookies, {
        method: "POST",
        headers: { origin: origin.origin },
    });
    assert.equal(end.status, 303);
    const logoutUrl = new URL(end.headers.get("location"));
    assert.equal(logoutUrl.origin, provider);
    assert.ok(logoutUrl.pathname.endsWith("/protocol/openid-connect/logout"));
    const context = await browser(
        new URL("/api/auth/session", origin),
        appCookies,
    );
    assert.equal((await context.json()).authenticated, false);

    console.log(
        "PASS app-initiated logout clears the local session and redirects to provider logout",
    );
} finally {
    try {
        if (fixtureId && adminToken) {
            const existing = await admin("/users/" + fixtureId);
            assert.equal(
                existing.status,
                200,
                "Temporary identity must remain accessible for guarded cleanup",
            );

            if (existing.ok) {
                const record = await existing.json();
                assert.equal(
                    record.username,
                    username,
                    "Only delete the fixture created by this run",
                );
                assert.equal(record.email, username + "@example.invalid");

                if (record.attributes?.aviate_test_fixture) {
                    assert.equal(
                        record.attributes.aviate_test_fixture[0],
                        fixtureTag,
                    );
                }

                const removed = await admin("/users/" + fixtureId, {
                    method: "DELETE",
                });
                assert.equal(removed.status, 204);

                if (fixtureOrganizationCreated) {
                    const owned = await pool.query(
                        "SELECT name FROM organizations WHERE id=$1",
                        [fixtureOrganizationId],
                    );

                    assert.equal(
                        owned.rows[0]?.name,
                        "Integration check " + fixtureTag,
                        "Clean up only this run's organization",
                    );

                    await pool.query(
                        "DELETE FROM organization_invitation_events WHERE invitation_id IN (SELECT id FROM organization_invitations WHERE organization_id=$1)",
                        [fixtureOrganizationId],
                    );
                    await pool.query(
                        "DELETE FROM organization_invitations WHERE organization_id=$1",
                        [fixtureOrganizationId],
                    );
                    await pool.query(
                        "DELETE FROM organization_audit_events WHERE organization_id=$1",
                        [fixtureOrganizationId],
                    );
                    await pool.query(
                        "DELETE FROM organization_memberships WHERE organization_id=$1",
                        [fixtureOrganizationId],
                    );
                    await pool.query("DELETE FROM organizations WHERE id=$1", [
                        fixtureOrganizationId,
                    ]);
                }

                await pool.query(
                    "DELETE FROM organization_memberships WHERE user_id IN (SELECT id FROM app_users WHERE issuer=$1 AND subject=$2)",
                    [issuer.href.replace(/\/$/, ""), fixtureId],
                );
                await pool.query(
                    "DELETE FROM auth_sessions WHERE user_id IN (SELECT id FROM app_users WHERE issuer=$1 AND subject=$2)",
                    [issuer.href.replace(/\/$/, ""), fixtureId],
                );
                for (const table of [
                    "account_cart_merges",
                    "account_cart_items",
                    "account_carts",
                ])
                    await pool.query(
                        "DELETE FROM " +
                            table +
                            " WHERE user_id IN (SELECT id FROM app_users WHERE issuer=$1 AND subject=$2)",
                        [issuer.href.replace(/\/$/, ""), fixtureId],
                    );
                for (const table of [
                    "account_address_events",
                    "account_addresses",
                ])
                    await pool.query(
                        "DELETE FROM " +
                            table +
                            " WHERE user_id IN (SELECT id FROM app_users WHERE issuer=$1 AND subject=$2)",
                        [issuer.href.replace(/\/$/, ""), fixtureId],
                    );
                await pool.query(
                    "DELETE FROM app_users WHERE issuer=$1 AND subject=$2",
                    [issuer.href.replace(/\/$/, ""), fixtureId],
                );
                console.log(
                    "Removed temporary provider and application test identities",
                );
            }
        }
    } finally {
        await pool.end();
        if (child) {
            child.kill();
            await closed;
            console.log("Stopped the temporary app test server");
        }
    }
}
