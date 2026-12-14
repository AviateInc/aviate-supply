import assert from "node:assert/strict";

const base = process.env.SMOKE_ORIGIN || "http://127.0.0.1:3100";
let checks = 0;

const check = (condition, message) => {
    assert.ok(condition, message);
    checks++;
    console.log(`PASS ${message}`);
};

const responses = await Promise.all(
    ["/", "/procurement", "/api/health", "/api/punchout/session"].map((path) =>
        fetch(base + path),
    ),
);
const [home, procurement, health, session] = responses;

check(home.status === 200, "storefront returns 200");
const html = await home.text();

check(html.includes("Equipped for"), "storefront renders its content");
check(
    html.includes("2,000,000 products"),
    "demo storefront shows its catalog size",
);
const lastCatalogPage = await fetch(base + "/?page=83334");
check(
    lastCatalogPage.status === 200 &&
        (await lastCatalogPage.text()).includes("DEMO-GR-001-V249999"),
    "the last demo catalog page renders generated products",
);
check(procurement.status === 200, "procurement page returns 200");
check(
    (await procurement.text()).includes("Department of Energy"),
    "buyer onboarding content renders",
);
check(
    health.status === 200 && (await health.json()).catalog === "demo",
    "health identifies demo mode",
);
check(
    JSON.stringify(await session.json()) === "{}",
    "no fabricated buyer session",
);

const styles = [...html.matchAll(/href="([^" ]+\.css(?:\?[^" ]*)?)"/g)].map(
    (match) => match[1],
);
check(styles.length > 0, "production stylesheets are referenced");

for (const path of new Set(styles)) {
    const r = await fetch(new URL(path, base));
    check(
        r.status === 200 && (await r.text()).length > 100,
        "production stylesheet is served",
    );
}

const logo = await fetch(base + "/Aviate_gold.png");
check(
    logo.status === 200 && logo.headers.get("content-type")?.includes("image/"),
    "Aviate logo asset is served",
);

async function post(path, body, origin = base) {
    return fetch(base + path, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin },
        body: JSON.stringify(body),
    });
}

check(
    (await post("/api/admin/sandbox-orders", {})).status === 404,
    "sandbox order intake is disabled by default",
);
check(
    (await post("/api/admin/sandbox-orders/fulfillment", {})).status === 404,
    "sandbox fulfillment is disabled by default",
);

let r = await post("/api/checkout", {
    items: [
        { id: "safety-glasses", quantity: 2, price: 0 },
        { id: "copy-paper", quantity: 1, price: 0 },
    ],
});
const receipt = await r.json();
check(
    r.status === 200 &&
        receipt.subtotalCents === 7389 &&
        receipt.persisted === false &&
        receipt.charged === false,
    "checkout recomputes prices and identifies non-persisted demo result",
);

r = await post("/api/checkout", {
    items: [{ id: "sample-safety-glasses-249999", quantity: 2, price: 0 }],
});
check(
    r.status === 200 && (await r.json()).subtotalCents === 2490,
    "checkout resolves and reprices products from deep catalog pages",
);

r = await post("/api/checkout", {
    items: [{ id: "safety-glasses", quantity: -1 }],
});
check(r.status === 400, "checkout rejects negative quantities");
r = await post(
    "/api/checkout",
    { items: [{ id: "safety-glasses", quantity: 1 }] },
    "https://unapproved.example",
);
check(r.status === 403, "checkout rejects unapproved request origins");
r = await post("/api/punchout/return", {
    items: [{ id: "safety-glasses", quantity: 1 }],
});
check(r.status === 401, "cart return requires authenticated buyer session");
r = await post("/api/punchout/setup", {});
check(r.status === 503, "punchout setup is disabled by default");
r = await post("/api/purchase-orders", {});
check(r.status === 501, "purchase orders are not falsely acknowledged");
console.log(`${checks} HTTP checks passed`);
