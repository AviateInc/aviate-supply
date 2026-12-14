import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { createAccountSession, type AuthDatabase } from "../lib/auth/session";
import { sessionCookie, type AuthSettings } from "../lib/auth/settings";
import {
    measure,
    migrateBenchmarkDatabase,
    waitFor,
    withBenchmarkApp,
    withBenchmarkDatabase,
} from "./lib/benchmark";
import { benchmarkSandboxOrders } from "./lib/benchmark-sandbox-orders";

const host = "127.0.0.1";
const concurrency = 8;
const page = "/admin/platform-status";
const caption = "<caption>Service dependencies</caption>";
const pacificDate = new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "medium",
    timeZone: "America/Los_Angeles",
});

const statusViews = {
    ready: ["Ready", "Available", "Available"],
    degraded: ["Degraded", "Unavailable", "Available"],
    unavailable: ["Unavailable", "Available", "Unavailable"],
} as const;
type Readiness = keyof typeof statusViews;

async function withRedis(
    run: (url: string, pause: (paused: boolean) => void) => Promise<void>,
) {
    const name = `aviate-dashboard-redis-${randomBytes(5).toString("hex")}`;
    const docker = (...args: string[]) =>
        execFileSync("docker", args, {
            encoding: "utf8",
            timeout: 60_000,
            windowsHide: true,
        }).trim();
    docker(
        "run",
        "--detach",
        "--rm",
        "--name",
        name,
        "--memory",
        "128m",
        "-p",
        `${host}::6379`,
        "redis:7.4-alpine",
        "redis-server",
        "--save",
        "",
        "--appendonly",
        "no",
    );
    let paused = false;
    try {
        const address = docker("port", name, "6379/tcp");
        assert.match(address, /^127\.0\.0\.1:\d+$/);
        await waitFor(
            async () => docker("exec", name, "redis-cli", "ping") === "PONG",
            "benchmark Redis",
        );
        await run(`redis://${address}`, (value) => {
            if (value === paused) return;
            docker(value ? "pause" : "unpause", name);
            paused = value;
        });
    } finally {
        if (paused) docker("unpause", name);
        docker("stop", "-t", "1", name);
    }
}

async function sessions(
    database: AuthDatabase,
    settings: AuthSettings,
    role: "platform-admin" | "customer" | "fulfillment",
    count = concurrency,
) {
    const fixtures = [];
    for (let index = 0; index < count; index++) {
        const id = `${role}-${index}`;
        const name = `Benchmark ${id}`;
        const token = await createAccountSession(
            settings,
            {
                issuer: settings.issuer,
                subject: id,
                email: `${id}@example.test`,
                name,
                emailVerified: true,
                roles: role === "customer" ? [role] : ["customer", role],
                tokenExpiresAt: new Date(Date.now() + 900_000),
                sid: id,
            },
            {
                access_token: "fixture-access-token",
                token_type: "bearer",
                expires_in: 900,
            },
            undefined,
            database,
        );
        fixtures.push({ name, cookie: `${sessionCookie}=${token}` });
    }
    return fixtures;
}

async function readPage(origin: string, cookie?: string, route = page) {
    const response = await fetch(origin + route, {
        headers: cookie ? { cookie } : undefined,
        redirect: "manual",
        signal: AbortSignal.timeout(10_000),
    });
    return {
        status: response.status,
        location: response.headers.get("location"),
        html: await response.text(),
    };
}

async function checkDashboard(
    origin: string,
    session: { name: string; cookie: string },
    expected: Readiness,
) {
    const response = await readPage(origin, session.cookie);
    assert.equal(response.status, 200);
    const html = response.html.replaceAll("<!-- -->", "");
    assert.ok(html.includes("<h1>Platform status</h1>"));
    assert.ok(html.includes(`Signed in as ${session.name}`));
    assert.ok(html.includes(caption));
    const checkedAt = html.match(/<time datetime="([^"]+)">([^<]+)<\/time>/i);
    assert.ok(checkedAt, "dashboard renders the readiness check timestamp");
    assert.equal(
        checkedAt[2],
        `${pacificDate.format(new Date(checkedAt[1]))} PT`,
    );
    const [overall, redis, identity] = statusViews[expected];
    assert.ok(
        new RegExp(`Application readiness\\s*<strong>${overall}</strong>`).test(
            html,
        ),
        `dashboard should report ${overall}`,
    );
    for (const [label, state] of [
        ["PostgreSQL", "Available"],
        ["Redis", redis],
        ["Keycloak", identity],
    ]) {
        assert.ok(
            html.includes(`<th scope="row">${label}</th><td>${state}</td>`),
            `${label} should report ${state}`,
        );
    }
}

async function checkReadiness(origin: string, expected: Readiness) {
    const response = await fetch(origin + "/api/ready", {
        signal: AbortSignal.timeout(10_000),
    });
    assert.equal(response.status, expected === "unavailable" ? 503 : 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), { status: expected });
}

async function main() {
    let issuer = "";
    let identityAvailable = true;
    const identity = createServer((req, res) => {
        if (req.url !== "/realms/benchmark/.well-known/openid-configuration") {
            res.writeHead(404).end();
            return;
        }
        if (!identityAvailable) {
            res.writeHead(503).end();
            return;
        }
        res.writeHead(200, { "content-type": "application/json" }).end(
            JSON.stringify({
                issuer,
                authorization_endpoint: `${issuer}/auth`,
                token_endpoint: `${issuer}/token`,
                jwks_uri: `${issuer}/certs`,
                response_types_supported: ["code"],
                subject_types_supported: ["public"],
                id_token_signing_alg_values_supported: ["RS256"],
            }),
        );
    });
    identity.listen(0, host);
    try {
        await once(identity, "listening");
        const address = identity.address();
        assert.ok(address && typeof address !== "string");
        issuer = `http://${host}:${address.port}/realms/benchmark`;
        const secret = randomBytes(32).toString("base64url");
        const clientSecret = randomBytes(32).toString("base64url");
        await withBenchmarkDatabase(
            "dashboard",
            async (database, databaseUrl) => {
                await migrateBenchmarkDatabase(database);
                await withRedis((redisUrl, pauseRedis) =>
                    withBenchmarkApp(
                        databaseUrl,
                        {
                            CATALOG_MODE: "demo",
                            SANDBOX_ORDERS_ENABLED: "true",
                            AUTH_ENABLED: "true",
                            AUTH_SECRET: secret,
                            KEYCLOAK_ISSUER: issuer,
                            KEYCLOAK_ALLOW_HTTP: "true",
                            KEYCLOAK_INTERNAL_ORIGIN: "",
                            KEYCLOAK_CLIENT_ID: "dashboard-benchmark",
                            KEYCLOAK_CLIENT_SECRET: clientSecret,
                            REDIS_URL: redisUrl,
                        },
                        async (origin) => {
                            const settings = {
                                origin,
                                issuer,
                                clientId: "dashboard-benchmark",
                                clientSecret,
                                secret,
                                allowHttp: true,
                            };
                            const admins = await sessions(
                                database,
                                settings,
                                "platform-admin",
                            );
                            const customers = await sessions(
                                database,
                                settings,
                                "customer",
                            );
                            const anonymous = await readPage(origin);
                            const signIn =
                                "/sign-in?returnTo=%2Fadmin%2Fplatform-status";
                            if ([303, 307].includes(anonymous.status))
                                assert.ok(anonymous.location?.endsWith(signIn));
                            else {
                                assert.equal(anonymous.status, 200);
                                assert.ok(
                                    anonymous.html
                                        .match(
                                            /<meta[^>]+http-equiv="refresh"[^>]*>/i,
                                        )?.[0]
                                        ?.includes(signIn),
                                );
                            }
                            assert.ok(
                                !anonymous.html.includes(
                                    "Service dependencies",
                                ),
                            );

                            const run = async (
                                scenario: string,
                                requests: number,
                                sample: (index: number) => Promise<unknown>,
                            ) => {
                                const result = await measure(
                                    requests,
                                    concurrency,
                                    sample,
                                );
                                console.log(
                                    JSON.stringify({
                                        scenario,
                                        concurrency,
                                        ...result,
                                    }),
                                );
                                if (result.failures) process.exitCode = 1;
                            };
                            const verifyState = async (expected: Readiness) => {
                                await waitFor(async () => {
                                    await checkDashboard(
                                        origin,
                                        admins[0],
                                        expected,
                                    );
                                    await checkReadiness(origin, expected);
                                    return true;
                                }, `${expected} dashboard and public readiness`);
                            };

                            await verifyState("ready");
                            await run(
                                "Platform administrator with ready dependencies",
                                80,
                                (index) =>
                                    checkDashboard(
                                        origin,
                                        admins[index % concurrency],
                                        "ready",
                                    ),
                            );
                            await run(
                                "Customer denied access to platform status",
                                80,
                                async (index) => {
                                    const denied = await readPage(
                                        origin,
                                        customers[index % concurrency].cookie,
                                    );
                                    assert.ok(
                                        [404, 200].includes(denied.status),
                                    );
                                    const notFound =
                                        denied.status === 404 ||
                                        denied.html.includes(
                                            "NEXT_HTTP_ERROR_FALLBACK;404",
                                        );
                                    assert.ok(
                                        notFound,
                                        "customer must receive the not-found response, including streamed denials",
                                    );
                                    assert.ok(
                                        !denied.html.includes(
                                            "Service dependencies",
                                        ),
                                    );
                                },
                            );

                            pauseRedis(true);
                            await verifyState("degraded");
                            await run(
                                "Platform administrator during a Redis outage",
                                40,
                                (index) =>
                                    checkDashboard(
                                        origin,
                                        admins[index % concurrency],
                                        "degraded",
                                    ),
                            );
                            pauseRedis(false);
                            identityAvailable = false;
                            await verifyState("unavailable");
                            await run(
                                "Platform administrator during an identity discovery outage",
                                40,
                                (index) =>
                                    checkDashboard(
                                        origin,
                                        admins[index % concurrency],
                                        "unavailable",
                                    ),
                            );
                            identityAvailable = true;
                            await verifyState("ready");
                            console.log(
                                "PASS dashboard and public readiness recovered in the same application process",
                            );
                            const [fulfillment] = await sessions(
                                database,
                                settings,
                                "fulfillment",
                                1,
                            );
                            await benchmarkSandboxOrders({
                                database,
                                issuer,
                                admins,
                                customers,
                                fulfillment,
                                run,
                                read: (route, cookie) =>
                                    readPage(origin, cookie, route),
                            });
                        },
                    ),
                );
            },
        );
    } finally {
        await new Promise<void>((resolve) => identity.close(() => resolve()));
    }
}

main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
});
