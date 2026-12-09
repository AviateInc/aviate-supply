import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { totp } from "../scripts/lib/totp.mjs";

test("fixture TOTP agrees with independent RFC 6238 SHA1 test vectors", () => {
    const secret = "12345678901234567890";
    for (const [seconds, expected] of [
        [59, "94287082"],
        [1111111109, "07081804"],
        [1111111111, "14050471"],
        [1234567890, "89005924"],
        [2000000000, "69279037"],
        [20000000000, "65353130"],
    ] as const)
        assert.equal(totp(secret, seconds * 1000, 8, "utf8"), expected);
    assert.equal(
        totp("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", 59000, 8),
        "94287082",
    );
});

test("fresh realm requires password and OTP without a cookie-only or optional MFA path", async () => {
    const realm = JSON.parse(
        await readFile(
            new URL(
                "../keycloak/realm/aviate-supply-realm.json",
                import.meta.url,
            ),
            "utf8",
        ),
    );

    assert.equal(realm.otpPolicyType, "totp");
    assert.equal(realm.otpPolicyAlgorithm, "HmacSHA1");
    assert.equal(realm.otpPolicyDigits, 6);
    assert.equal(realm.otpPolicyPeriod, 30);
    assert.equal(realm.otpPolicyCodeReusable, false);

    const flow = realm.authenticationFlows.find(
        (f: { alias: string }) => f.alias === realm.browserFlow,
    );

    assert.equal(flow.topLevel, true);
    assert.equal(flow.authenticationExecutions.length, 1);
    assert.equal(flow.authenticationExecutions[0].requirement, "REQUIRED");

    const forms = realm.authenticationFlows.find(
        (f: { alias: string }) =>
            f.alias === flow.authenticationExecutions[0].flowAlias,
    );

    assert.deepEqual(
        forms.authenticationExecutions.map(
            (e: { authenticator: string; requirement: string }) => [
                e.authenticator,
                e.requirement,
            ],
        ),
        [
            ["auth-username-password-form", "REQUIRED"],
            ["auth-otp-form", "REQUIRED"],
        ],
    );
    assert.ok(
        realm.requiredActions.some(
            (action: {
                alias: string;
                enabled: boolean;
                defaultAction: boolean;
            }) =>
                action.alias === "CONFIGURE_TOTP" &&
                action.enabled &&
                action.defaultAction,
        ),
    );

    assert.ok(
        realm.requiredActions.some(
            (action: { alias: string; enabled: boolean }) =>
                action.alias === "VERIFY_EMAIL" && action.enabled,
        ),
    );
    for (const client of realm.clients) {
        assert.equal(client.directAccessGrantsEnabled, false);
        assert.equal(client.implicitFlowEnabled, false);
    }
});
