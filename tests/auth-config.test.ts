import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parse } from "yaml";

test("default Compose gates web startup on migrations and healthy dependencies", async () => {
    const { services } = parse(
        await readFile(new URL("../compose.yaml", import.meta.url), "utf8"),
    );

    assert.match(
        services.keycloak.image,
        /^quay\.io\/keycloak\/keycloak:\d+\.\d+\.\d+$/,
    );
    assert.equal(
        services.keycloak.depends_on["keycloak-db"].condition,
        "service_healthy",
    );
    assert.deepEqual(services.web.depends_on, {
        migrate: { condition: "service_completed_successfully" },
        redis: { condition: "service_healthy" },
        keycloak: { condition: "service_healthy" },
    });
    assert.deepEqual(services.migrate.depends_on, {
        postgres: { condition: "service_healthy" },
    });
    assert.equal(services.migrate.profiles, undefined);
    assert.match(
        services["keycloak-db"].healthcheck.test.join(" "),
        /pg_isready/,
    );
    assert.ok(
        !services["keycloak-db"].healthcheck.test
            .join(" ")
            .includes("/health/ready"),
    );
    const probe = services.keycloak.healthcheck.test.join(" ");
    assert.match(probe, /\/health\/ready/);
    assert.match(probe, /9000/);
    assert.ok(probe.includes("\\r\\n"));
    assert.ok(!probe.includes("\\\\r\\\\n"));

    for (const service of Object.values(services) as {
        depends_on?: Record<string, unknown>;
    }[]) {
        for (const dependency of Object.keys(service.depends_on || {}))
            assert.ok(
                services[dependency],
                "Referenced Docker service must exist",
            );
    }

    assert.deepEqual(services.keycloak.ports, ["127.0.0.1:8080:8080"]);
    assert.notEqual(
        services["keycloak-db"].environment.POSTGRES_DB,
        services.postgres.environment.POSTGRES_DB,
    );
});

test("imported client uses PKCE, a supplied secret and session-scoped back-channel logout", async () => {
    const realm = JSON.parse(
        await readFile(
            new URL(
                "../keycloak/realm/aviate-supply-realm.json",
                import.meta.url,
            ),
            "utf8",
        ),
    );
    const client = realm.clients.find(
        (item: { clientId: string }) => item.clientId === "aviate-supply-web",
    );

    assert.equal(client.publicClient, false);
    assert.equal(client.directAccessGrantsEnabled, false);
    assert.equal(client.implicitFlowEnabled, false);
    assert.equal(client.frontchannelLogout, false);
    assert.equal(client.attributes["pkce.code.challenge.method"], "S256");
    assert.equal(
        client.attributes["backchannel.logout.url"],
        "$" + "{AVIATE_BACKCHANNEL_LOGOUT_URL}",
    );
    assert.equal(
        client.attributes["backchannel.logout.session.required"],
        "true",
    );
    assert.equal(client.secret, "$" + "{KEYCLOAK_CLIENT_SECRET}");
});
