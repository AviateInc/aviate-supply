import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, readdir, rm, rmdir } from "node:fs/promises";
import { request as proxyRequest } from "node:http";
import { Agent, createServer, request } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { escapeXml } from "../lib/cxml";
import {
    measure,
    withBenchmarkApp,
    withBenchmarkDatabase,
} from "./lib/benchmark";

const host = "127.0.0.1";
const concurrency = 8;
const rounds = 80;
const catalogCart = {
    id: "safety-glasses",
    sku: "DEMO-GR-001",
    unit: "12.45",
    total: "24.90",
    quantity: 2,
};
const officeCart = {
    id: "copy-paper",
    sku: "DEMO-ST-001",
    unit: "48.99",
    total: "146.97",
    quantity: 3,
};
const xml = new XMLParser({ ignoreAttributes: false, parseTagValue: false });

function parseXml(body: string) {
    assert.equal(XMLValidator.validate(body), true);
    return xml.parse(body).cXML;
}

function fixtureBuyer(origin: string, id: string, cart: typeof catalogCart) {
    return {
        config: {
            id,
            name: `Benchmark ${id}`,
            fromDomain: "NetworkID",
            fromIdentity: `buyer-${id}`,
            senderDomain: "NetworkID",
            senderIdentity: `hub-${id}`,
            secret: randomBytes(24).toString("base64url"),
            toDomain: "NetworkID",
            toIdentity: "aviate-benchmark",
            returnUrls: [`${origin}/mock-buyer/${id}`],
        },
        cart,
    };
}

type Buyer = ReturnType<typeof fixtureBuyer>;

function setupXml({ config }: Buyer, payloadId: string, cookie: string) {
    return `<cXML payloadID="${payloadId}"><Header>
        <From><Credential domain="${config.fromDomain}"><Identity>${config.fromIdentity}</Identity></Credential></From>
        <To><Credential domain="${config.toDomain}"><Identity>${config.toIdentity}</Identity></Credential></To>
        <Sender><Credential domain="${config.senderDomain}"><Identity>${config.senderIdentity}</Identity><SharedSecret>${config.secret}</SharedSecret></Credential></Sender>
    </Header><Request deploymentMode="test"><PunchOutSetupRequest operation="create">
        <BuyerCookie>${escapeXml(cookie)}</BuyerCookie><BrowserFormPost><URL>${config.returnUrls[0]}</URL></BrowserFormPost>
    </PunchOutSetupRequest></Request></cXML>`;
}

function tlsRequest(origin: string, agent: Agent) {
    return (
        path: string,
        options: { headers?: Record<string, string>; body?: string } = {},
    ) =>
        new Promise<{
            status: number | undefined;
            headers: import("node:http").IncomingHttpHeaders;
            body: string;
        }>((resolve, reject) => {
            const target = new URL(path, origin);
            assert.equal(target.origin, origin);
            const call = request(
                target,
                {
                    agent,
                    method: options.body === undefined ? "GET" : "POST",
                    headers: options.headers,
                    signal: AbortSignal.timeout(10_000),
                },
                async (response) => {
                    try {
                        const chunks = [];
                        for await (const chunk of response)
                            chunks.push(Buffer.from(chunk));
                        resolve({
                            status: response.statusCode,
                            headers: response.headers,
                            body: Buffer.concat(chunks).toString("utf8"),
                        });
                    } catch (error) {
                        reject(error);
                    }
                },
            );
            call.on("error", reject);
            call.end(options.body);
        });
}

async function roundTrip(
    send: ReturnType<typeof tlsRequest>,
    origin: string,
    buyer: Buyer,
    payloadId: string,
    checkGuards = false,
) {
    const buyerCookie = `${buyer.config.id}&cart-${payloadId}`;
    const setupInput = {
        headers: { "content-type": "application/xml" },
        body: setupXml(buyer, payloadId, buyerCookie),
    };
    const setup = await send("/api/punchout/setup", setupInput);
    assert.equal(setup.status, 200, "cXML setup");
    const setupResult = parseXml(setup.body).Response;
    assert.equal(setupResult.Status["@_code"], "200");
    const launchUrl = setupResult.PunchOutSetupResponse.StartPage.URL;
    const launch = await send(launchUrl);
    assert.equal(launch.status, 307, "one-time launch");
    assert.equal(launch.headers.location, `${origin}/`);
    const secureCookie = launch.headers["set-cookie"]?.[0] ?? "";
    assert.match(secureCookie, /^aviate-punchout=[\w-]+;/);
    assert.match(secureCookie, /; Secure/i);
    assert.match(secureCookie, /; HttpOnly/i);
    assert.match(secureCookie, /; Path=\/;/i);
    assert.match(secureCookie, /; SameSite=lax/i);
    const cookie = secureCookie.split(";", 1)[0];
    const session = await send("/api/punchout/session", {
        headers: { cookie },
    });
    assert.equal(session.status, 200);
    const context = JSON.parse(session.body);
    assert.deepEqual(Object.keys(context).sort(), ["buyer", "cartNamespace"]);
    assert.equal(context.buyer, buyer.config.name);
    assert.match(context.cartNamespace, /^[\da-f-]{36}$/);

    const cart = buyer.cart;
    const cartBody = JSON.stringify({
        items: [{ id: cart.id, quantity: cart.quantity, price: 0 }],
    });
    const headers = { origin, cookie, "content-type": "application/json" };
    const returned = await send("/api/punchout/return", {
        headers,
        body: cartBody,
    });
    assert.equal(returned.status, 200, "server-priced cart return");
    const result = JSON.parse(returned.body);
    assert.equal(result.returnUrl, buyer.config.returnUrls[0]);
    const receipt = await send(result.returnUrl, {
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ "cXML-urlencoded": result.xml }).toString(),
    });
    assert.equal(receipt.status, 200, "mock buyer received the form");
    const purchased = parseXml(receipt.body);
    assert.equal(
        purchased.Header.To.Credential.Identity,
        buyer.config.fromIdentity,
    );
    assert.equal(purchased.Message["@_deploymentMode"], "test");
    const message = purchased.Message.PunchOutOrderMessage;
    assert.equal(message.BuyerCookie, buyerCookie);
    assert.deepEqual(message.PunchOutOrderMessageHeader.Total.Money, {
        "#text": cart.total,
        "@_currency": "USD",
    });
    assert.equal(message.ItemIn["@_quantity"], String(cart.quantity));
    assert.equal(message.ItemIn.ItemID.SupplierPartID, cart.sku);
    assert.deepEqual(message.ItemIn.ItemDetail.UnitPrice.Money, {
        "#text": cart.unit,
        "@_currency": "USD",
    });

    if (checkGuards) {
        assert.equal(
            (await send("/api/punchout/setup", setupInput)).status,
            400,
            "duplicate buyer payload",
        );
        assert.equal((await send(launchUrl)).status, 410, "reused launch URL");
        assert.equal(
            (
                await send("/api/punchout/return", {
                    headers: { origin },
                    body: cartBody,
                })
            ).status,
            401,
            "cart return without session",
        );
        assert.equal(
            (
                await send("/api/punchout/return", {
                    headers: {
                        ...headers,
                        origin: "https://unapproved.invalid",
                    },
                    body: cartBody,
                })
            ).status,
            403,
            "cross-origin cart return",
        );
        assert.equal(
            (await send("/api/checkout", { headers, body: cartBody })).status,
            409,
            "punchout cart cannot use checkout",
        );
    }
    return String(context.cartNamespace);
}

async function main() {
    const temporary = await mkdtemp(join(tmpdir(), "aviate-punchout-"));
    const keyPath = join(temporary, "key.pem");
    const certPath = join(temporary, "cert.pem");
    try {
        execFileSync(
            process.env.OPENSSL_BIN || "openssl",
            [
                "req",
                "-x509",
                "-newkey",
                "rsa:2048",
                "-nodes",
                "-days",
                "1",
                "-subj",
                `/CN=${host}`,
                "-addext",
                `subjectAltName=IP:${host}`,
                "-keyout",
                keyPath,
                "-out",
                certPath,
            ],
            { stdio: "ignore", timeout: 20_000, windowsHide: true },
        );
        const [key, cert] = await Promise.all([
            readFile(keyPath),
            readFile(certPath),
        ]);
        const agent = new Agent({ ca: cert, keepAlive: true });
        let backend: URL | undefined;
        const server = createServer({ key, cert }, (incoming, outgoing) => {
            if (
                incoming.method === "POST" &&
                /^\/mock-buyer\/(safety|office)$/.test(incoming.url ?? "")
            ) {
                incoming.setEncoding("utf8");
                let body = "";
                incoming.on("data", (chunk: string) => {
                    body += chunk;
                });
                incoming.on("end", () => {
                    const message = new URLSearchParams(body).get(
                        "cXML-urlencoded",
                    );
                    outgoing.writeHead(message ? 200 : 400, {
                        "content-type": "application/xml",
                    });
                    outgoing.end(message ?? "");
                });
                return;
            }
            if (!backend) {
                outgoing.writeHead(503).end();
                return;
            }
            const upstream = proxyRequest(
                {
                    hostname: backend.hostname,
                    port: backend.port,
                    path: incoming.url,
                    method: incoming.method,
                    headers: {
                        ...incoming.headers,
                        "x-forwarded-proto": "https",
                    },
                },
                (response) => {
                    outgoing.writeHead(
                        response.statusCode ?? 502,
                        response.headers,
                    );
                    response.pipe(outgoing);
                },
            );
            upstream.on("error", () => outgoing.writeHead(502).end());
            incoming.pipe(upstream);
        });
        server.listen(0, host);
        try {
            await once(server, "listening");
            const address = server.address();
            assert.ok(address && typeof address !== "string");
            const origin = `https://${host}:${address.port}`;
            const buyers = [
                fixtureBuyer(origin, "safety", catalogCart),
                fixtureBuyer(origin, "office", officeCart),
            ];
            const send = tlsRequest(origin, agent);
            await withBenchmarkDatabase(
                "punchout",
                async (database, databaseUrl) => {
                    const migrations = new URL("../db/", import.meta.url);
                    for (const migration of (await readdir(migrations))
                        .filter((file) => file.endsWith(".sql"))
                        .sort()) {
                        await database.query(
                            await readFile(
                                new URL(migration, migrations),
                                "utf8",
                            ),
                        );
                    }
                    await withBenchmarkApp(
                        databaseUrl,
                        {
                            CATALOG_MODE: "demo",
                            APP_ORIGIN: origin,
                            PUNCHOUT_SANDBOX_ENABLED: "true",
                            PUNCHOUT_BUYERS_JSON: JSON.stringify(
                                buyers.map(({ config }) => config),
                            ),
                        },
                        async (appOrigin) => {
                            backend = new URL(appOrigin);
                            const namespaces = new Set<string>();
                            const run = async (
                                buyer: Buyer,
                                payloadId: string,
                                checkGuards = false,
                            ) => {
                                const namespace = await roundTrip(
                                    send,
                                    origin,
                                    buyer,
                                    payloadId,
                                    checkGuards,
                                );
                                assert.ok(
                                    !namespaces.has(namespace),
                                    "sessions use distinct cart namespaces",
                                );
                                namespaces.add(namespace);
                            };
                            for (const buyer of buyers)
                                await run(buyer, "warm-up", true);
                            const result = await measure(
                                rounds,
                                concurrency,
                                (index) =>
                                    run(
                                        buyers[index % buyers.length],
                                        `round-${Math.floor(index / buyers.length)}`,
                                    ),
                            );
                            const {
                                rows: [state],
                            } = await database.query<{
                                sessions: number;
                                launched: number;
                                orders: number;
                            }>(
                                `SELECT count(*)::int AS sessions, count(launched_at)::int AS launched,
                            (SELECT count(*)::int FROM orders) AS orders FROM punchout_sessions`,
                            );
                            console.log(
                                JSON.stringify({
                                    scenario:
                                        "Punchout setup, launch, session, cart return and HTTPS form post",
                                    concurrency,
                                    ...result,
                                    database: state,
                                }),
                            );
                            assert.equal(state.orders, 0);
                            if (result.failures) process.exitCode = 1;
                            else
                                assert.deepEqual(state, {
                                    sessions: rounds + buyers.length,
                                    launched: rounds + buyers.length,
                                    orders: 0,
                                });
                        },
                    );
                },
            );
        } finally {
            agent.destroy();
            await new Promise<void>((resolve) => server.close(() => resolve()));
        }
    } finally {
        await Promise.all([
            rm(keyPath, { force: true }),
            rm(certPath, { force: true }),
        ]);
        await rmdir(temporary);
    }
}

main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
});
