import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cp, access } from "node:fs/promises";
import { createServer } from "node:net";
import { once } from "node:events";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const standalone = path.join(root, ".next", "standalone");

await access(path.join(standalone, "server.js"));
await cp(
    path.join(root, ".next", "static"),
    path.join(standalone, ".next", "static"),
    { recursive: true },
);
await cp(path.join(root, "public"), path.join(standalone, "public"), {
    recursive: true,
});

const reservation = createServer();
reservation.listen(0, "127.0.0.1");

await once(reservation, "listening");
const port = reservation.address().port;
await new Promise((resolve) => reservation.close(resolve));

const origin = `http://127.0.0.1:${port}`;
const child = spawn(process.execPath, ["server.js"], {
    cwd: standalone,
    env: {
        ...process.env,
        PORT: String(port),
        HOSTNAME: "127.0.0.1",
        APP_ORIGIN: origin,
        AUTH_ENABLED: "false",
        DATABASE_URL: "",
        REDIS_URL: "",
        CATALOG_MODE: "demo",
        SANDBOX_ORDERS_ENABLED: "true",
    },
    stdio: "ignore",
});

let exited = false;
const closed = once(child, "close").then(() => {
    exited = true;
});

try {
    let ready = false;
    for (let attempt = 0; attempt < 50; attempt++) {
        if (exited)
            throw new Error(
                "Temporary application server exited before it was ready",
            );

        try {
            const response = await fetch(origin + "/api/auth/session", {
                signal: AbortSignal.timeout(1000),
            });
            ready = response.status === 200;
        } catch {
            /* Wait for startup. */
        }

        if (ready) break;
        await new Promise((resolve) => setTimeout(resolve, 200));
    }

    assert.ok(ready, "temporary application server must start");
    const readiness = await fetch(origin + "/api/ready");
    assert.equal(readiness.status, 503);
    assert.equal(readiness.headers.get("cache-control"), "no-store");
    assert.deepEqual(await readiness.json(), { status: "unavailable" });
    console.log(
        "PASS readiness reports only aggregate status when a required database is missing",
    );
    let response = await fetch(origin + "/sign-in");
    assert.equal(response.status, 200);
    const html = await response.text();

    assert.ok(html.includes("Continue to secure sign-in"));
    assert.ok(html.includes("Account access is being set up"));
    assert.ok(html.includes("Aviate_gold.png"));

    console.log(
        "PASS branded sign-in page renders safely when identity is not configured",
    );

    response = await fetch(origin + "/account", { redirect: "manual" });
    assert.ok([303, 307].includes(response.status));
    assert.ok(response.headers.get("location").includes("/sign-in"));

    console.log("PASS private account page redirects anonymous users");
    for (const route of [
        "/admin",
        "/admin/organizations",
        "/admin/platform-status",
        "/admin/staples-reconciliation",
        "/admin/staples-catalog",
        "/admin/staples-reconciliation/00000000-0000-0000-0000-000000000001",
        "/account/addresses",
        "/admin/organizations/00000000-0000-0000-0000-000000000001",
        "/account/organizations/00000000-0000-0000-0000-000000000001",
    ]) {
        const protectedPage = await fetch(origin + route, {
            redirect: "manual",
        });
        if ([303, 307].includes(protectedPage.status)) {
            assert.ok(
                protectedPage.headers.get("location").includes("/sign-in"),
            );
        } else {
            // A loading boundary can flush before redirect() emits its browser redirect tag.
            assert.equal(protectedPage.status, 200, route);
            const body = await protectedPage.text();
            const refresh = body.match(
                /<meta[^>]+http-equiv="refresh"[^>]*>/i,
            )?.[0];
            assert.ok(
                refresh?.includes("/sign-in"),
                "Streamed page must redirect to sign-in: " + route,
            );
            assert.ok(
                !body.includes(
                    "Connected organizations and their current membership counts.",
                ),
            );
            assert.ok(!body.includes("Organization members"));
        }
    }
    console.log("PASS staff and business pages redirect anonymous visitors");
    const anonymousMutation = await fetch(origin + "/api/admin/organizations", {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: "{}",
    });
    assert.equal(anonymousMutation.status, 401);
    assert.equal(anonymousMutation.headers.get("cache-control"), "no-store");
    console.log("PASS organization mutations reject anonymous callers");
    for (const route of [
        "/api/admin/sandbox-orders",
        "/api/admin/sandbox-orders/fulfillment",
    ]) {
        const requestSandbox = (requestOrigin) =>
            fetch(origin + route, {
                method: "POST",
                headers: {
                    origin: requestOrigin,
                    "content-type": "application/json",
                },
                body: "{}",
            });
        const anonymous = await requestSandbox(origin);
        assert.equal(anonymous.status, 401, route);
        assert.equal(anonymous.headers.get("cache-control"), "no-store");
        assert.equal(
            (await requestSandbox("https://unapproved.invalid")).status,
            403,
            route,
        );
    }
    console.log(
        "PASS sandbox order and fulfillment endpoints reject anonymous and foreign-origin requests",
    );
    const anonymousAddresses = await fetch(origin + "/api/account/addresses");
    assert.equal(anonymousAddresses.status, 401);
    assert.equal(anonymousAddresses.headers.get("cache-control"), "no-store");
    const anonymousAddressWrite = await fetch(
        origin + "/api/account/addresses",
        {
            method: "POST",
            headers: { origin, "content-type": "application/json" },
            body: "{}",
        },
    );
    assert.equal(anonymousAddressWrite.status, 401);
    const foreignAddressWrite = await fetch(origin + "/api/account/addresses", {
        method: "POST",
        headers: {
            origin: "https://unapproved.invalid",
            "content-type": "application/json",
        },
        body: "{}",
    });
    assert.equal(foreignAddressWrite.status, 403);
    console.log(
        "PASS personal addresses reject anonymous and foreign-origin requests",
    );
    const anonymousCart = await fetch(origin + "/api/cart");
    assert.equal(anonymousCart.status, 401);
    assert.equal(anonymousCart.headers.get("cache-control"), "no-store");
    const anonymousCartWrite = await fetch(origin + "/api/cart", {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: "{}",
    });
    assert.equal(anonymousCartWrite.status, 401);
    const foreignCart = await fetch(origin + "/api/cart", {
        method: "POST",
        headers: {
            origin: "https://unapproved.invalid",
            "content-type": "application/json",
        },
        body: "{}",
    });
    assert.equal(foreignCart.status, 403);
    console.log(
        "PASS account carts reject anonymous writes and foreign origins",
    );
    for (const route of [
        "/api/organizations/memberships",
        "/api/organizations/invitations",
    ]) {
        const anonymous = await fetch(origin + route, {
            method: "POST",
            headers: { origin, "content-type": "application/json" },
            body: "{}",
        });
        assert.equal(anonymous.status, 401);
        assert.equal(anonymous.headers.get("cache-control"), "no-store");
        const foreign = await fetch(origin + route, {
            method: "POST",
            headers: {
                origin: "https://unapproved.invalid",
                "content-type": "application/json",
            },
            body: "{}",
        });
        assert.equal(foreign.status, 403);
    }
    console.log(
        "PASS scoped organization APIs reject anonymous and foreign-origin requests",
    );
    const anonymousInvitation = await fetch(origin + "/api/admin/invitations", {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: "{}",
    });
    assert.equal(anonymousInvitation.status, 401);
    const invitePage = await fetch(origin + "/invite");
    assert.equal(invitePage.status, 200);
    const inviteHtml = await invitePage.text();
    assert.ok(inviteHtml.includes("You have been invited."));
    assert.ok(inviteHtml.includes("no-referrer"));
    const foreignInvitation = await fetch(origin + "/api/invitations", {
        method: "POST",
        headers: {
            origin: "https://unapproved.invalid",
            "content-type": "application/json",
        },
        body: "{}",
    });
    assert.equal(foreignInvitation.status, 403);
    console.log(
        "PASS invitation page privacy metadata and anonymous/origin boundaries",
    );

    response = await fetch(origin + "/api/auth/session");
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), {
        configured: false,
        authenticated: false,
        user: null,
    });

    console.log(
        "PASS public session context exposes no credentials or private account data",
    );

    for (const route of ["login", "logout"]) {
        response = await fetch(`${origin}/api/auth/${route}`, {
            method: "POST",
            headers: { origin: "https://unapproved.example" },
        });
        assert.equal(response.status, 403);
    }

    response = await fetch(origin + "/api/auth/login", {
        method: "POST",
        headers: {
            origin,
            "content-type": "application/x-www-form-urlencoded",
        },
        body: "returnTo=%2Faccount",
    });
    assert.equal(response.status, 503);
    response = await fetch(
        origin + "/api/auth/callback?code=unapproved&state=unapproved",
    );
    assert.equal(response.status, 503);

    console.log(
        "PASS authentication endpoints fail closed without configuration and reject foreign origins",
    );

    response = await fetch(origin + "/signed-out");
    assert.equal(response.status, 200);
    assert.match(
        (await response.text()).replace(/<[^>]*>/g, ""),
        /You[’']re signed out/,
    );
    console.log("PASS signed-out page renders");
} finally {
    if (!exited) child.kill();
    await closed;
    console.log("Stopped temporary authentication UI test server");
}
