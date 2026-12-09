import assert from "node:assert/strict";

const port = process.env.DEV_PORT || "3000";

// Simulate the Origin/Referer headers sent by a real browser. Requests without
// those headers can hide Next.js development-origin failures.
for (const host of ["localhost", "127.0.0.1"]) {
    const origin = `http://${host}:${port}`;
    const page = await fetch(origin, { signal: AbortSignal.timeout(10000) });
    assert.equal(page.status, 200, `${host}: storefront must load`);

    const html = await page.text();
    const scripts = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map(
        (match) => match[1],
    );

    assert.ok(scripts.length > 0, `${host}: client scripts must be present`);

    await Promise.all(
        scripts.map(async (path) => {
            const response = await fetch(new URL(path, origin), {
                headers: {
                    Origin: origin,
                    Referer: `${origin}/`,
                    "Sec-Fetch-Mode": "no-cors",
                    "Sec-Fetch-Site": "same-origin",
                },
                signal: AbortSignal.timeout(10000),
            });
            assert.equal(
                response.status,
                200,
                `${host}: client script ${path} must not be blocked`,
            );
            assert.match(
                response.headers.get("content-type") || "",
                /javascript/,
            );
        }),
    );

    console.log(
        `PASS ${host}: storefront and all ${scripts.length} client scripts are accessible`,
    );
}
