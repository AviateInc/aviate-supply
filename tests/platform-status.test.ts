import assert from "node:assert/strict";
import { test } from "node:test";
import {
    platformReadiness,
    type PlatformDependencies,
} from "../lib/platform-status";

test("readiness distinguishes a cache outage from an unavailable required service", () => {
    const available: PlatformDependencies = {
        postgres: "available",
        redis: "available",
        keycloak: "available",
    };
    assert.equal(platformReadiness(available, true), "ready");
    assert.equal(
        platformReadiness({ ...available, redis: "unavailable" }, true),
        "degraded",
    );
    assert.equal(
        platformReadiness({ ...available, postgres: "unavailable" }, true),
        "unavailable",
    );
    assert.equal(
        platformReadiness(
            { ...available, keycloak: "unavailable", redis: "unavailable" },
            true,
        ),
        "unavailable",
    );

    const unconfigured: PlatformDependencies = {
        postgres: "not configured",
        redis: "not configured",
        keycloak: "not configured",
    };
    assert.equal(platformReadiness(unconfigured, false), "ready");
    assert.equal(platformReadiness(unconfigured, true), "unavailable");
});
