import { readFile } from "node:fs/promises";
import { parseEnv } from "node:util";
import { Pool } from "pg";

const root = new URL("../", import.meta.url);
const env = {
    ...parseEnv(await readFile(new URL(".env", root), "utf8")),
    ...parseEnv(await readFile(new URL(".env.local", root), "utf8")),
};
const spec = JSON.parse(
    await readFile(
        new URL("keycloak/realm/aviate-supply-realm.json", root),
        "utf8",
    ),
);
const issuer = new URL(env.KEYCLOAK_ISSUER);
const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);

if (
    issuer.protocol !== "http:" ||
    !loopback.has(issuer.hostname) ||
    issuer.pathname !== "/realms/aviate-supply"
)
    throw Error(
        "This setup script is restricted to the bundled local Aviate Supply realm",
    );

const apply = process.argv.includes("--apply");
const tokenResponse = await fetch(
    issuer.origin + "/realms/master/protocol/openid-connect/token",
    {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
            grant_type: "password",
            client_id: "admin-cli",
            username: env.KEYCLOAK_ADMIN_USERNAME,
            password: env.KEYCLOAK_ADMIN_PASSWORD,
        }),
        signal: AbortSignal.timeout(10000),
    },
);

if (!tokenResponse.ok)
    throw Error("Local identity administrator authentication failed");

const token = (await tokenResponse.json()).access_token;

async function admin(path, method = "GET", body) {
    const response = await fetch(
        issuer.origin + "/admin/realms/aviate-supply" + path,
        {
            method,
            headers: {
                authorization: "Bearer " + token,
                "content-type": "application/json",
            },
            body: body === undefined ? undefined : JSON.stringify(body),
            signal: AbortSignal.timeout(10000),
        },
    );
    if (!response.ok)
        throw Error(
            "Identity configuration request failed (" + response.status + ")",
        );
    const text = await response.text();
    return text ? JSON.parse(text) : undefined;
}

const policyKeys = [
    "otpPolicyType",
    "otpPolicyAlgorithm",
    "otpPolicyDigits",
    "otpPolicyPeriod",
    "otpPolicyLookAheadWindow",
    "otpPolicyCodeReusable",
];

function validExecutions(executions, expected) {
    const direct = executions.filter((e) => e.level === 0);
    return (
        direct.length === expected.length &&
        expected.every(
            (item, index) =>
                direct[index]?.requirement === "REQUIRED" &&
                (item.authenticatorFlow
                    ? direct[index]?.displayName === item.flowAlias &&
                      direct[index]?.authenticationFlow === true
                    : direct[index]?.providerId === item.authenticator),
        )
    );
}

async function verify() {
    const realm = await admin("");
    if (
        realm.browserFlow !== spec.browserFlow ||
        !policyKeys.every((key) => realm[key] === spec[key])
    )
        return false;

    for (const flow of spec.authenticationFlows) {
        const executions = await admin(
            "/authentication/flows/" +
                encodeURIComponent(flow.alias) +
                "/executions",
        );
        if (!validExecutions(executions, flow.authenticationExecutions))
            return false;
    }

    const actions = await admin("/authentication/required-actions");
    return actions.some(
        (action) =>
            action.alias === "CONFIGURE_TOTP" &&
            action.enabled &&
            action.defaultAction,
    );
}

if (!apply) {
    if (!(await verify()))
        throw Error(
            "MFA configuration is incomplete; run npm run auth:mfa:apply",
        );
    console.log(
        "PASS required password + TOTP flow, enrollment and Microsoft Authenticator-compatible policy",
    );
} else {
    const database = new URL(env.DATABASE_URL);
    if (!loopback.has(database.hostname))
        throw Error(
            "Session reset is restricted to the local commerce database",
        );

    const pool = new Pool({
        connectionString: env.DATABASE_URL,
        connectionTimeoutMillis: 3000,
    });

    try {
        await pool.query("SELECT 1 FROM auth_sessions LIMIT 1");
        const flows = await admin("/authentication/flows");
        const top = spec.authenticationFlows[0];
        const forms = spec.authenticationFlows[1];

        if (!flows.some((flow) => flow.alias === top.alias)) {
            await admin("/authentication/flows", "POST", {
                alias: top.alias,
                description: top.description,
                providerId: "basic-flow",
                topLevel: true,
                builtIn: false,
            });
        }

        let executions = await admin(
            "/authentication/flows/" + top.alias + "/executions",
        );

        if (!executions.some((e) => e.displayName === forms.alias)) {
            await admin(
                "/authentication/flows/" + top.alias + "/executions/flow",
                "POST",
                {
                    alias: forms.alias,
                    description: forms.description,
                    type: "basic-flow",
                    provider: "basic-flow",
                },
            );
        }

        let children = await admin(
            "/authentication/flows/" + forms.alias + "/executions",
        );

        for (const item of forms.authenticationExecutions) {
            if (!children.some((e) => e.providerId === item.authenticator))
                await admin(
                    "/authentication/flows/" +
                        forms.alias +
                        "/executions/execution",
                    "POST",
                    { provider: item.authenticator },
                );
        }

        // Refuse to bind a conflicting flow instead of silently disabling unknown executions.
        for (const flow of spec.authenticationFlows) {
            executions = await admin(
                "/authentication/flows/" + flow.alias + "/executions",
            );
            const direct = executions.filter((e) => e.level === 0);

            if (direct.length !== flow.authenticationExecutions.length)
                throw Error(
                    "Conflicting custom MFA flow; review it in Keycloak",
                );

            for (let i = 0; i < direct.length; i++) {
                const expected = flow.authenticationExecutions[i];
                const execution = direct[i];

                if (
                    expected.authenticatorFlow
                        ? execution.displayName !== expected.flowAlias
                        : execution.providerId !== expected.authenticator
                )
                    throw Error("Unexpected MFA execution ordering");
                await admin(
                    "/authentication/flows/" + flow.alias + "/executions",
                    "PUT",
                    { ...execution, requirement: "REQUIRED" },
                );
            }
        }

        const actions = await admin("/authentication/required-actions");
        const otp = actions.find((action) => action.alias === "CONFIGURE_TOTP");

        if (!otp) throw Error("Configure OTP required action is unavailable");
        await admin("/authentication/required-actions/CONFIGURE_TOTP", "PUT", {
            ...otp,
            enabled: true,
            defaultAction: true,
        });
        const patch = { browserFlow: spec.browserFlow };

        for (const key of policyKeys) patch[key] = spec[key];
        await admin("", "PUT", patch);

        if (!(await verify())) throw Error("MFA policy verification failed");
        await admin("/logout-all", "POST");

        const removed = await pool.query(
            "DELETE FROM auth_sessions s USING app_users u WHERE s.user_id=u.id AND u.issuer=$1",
            [issuer.href.replace(/\/$/, "")],
        );
        console.log(
            "PASS local MFA policy applied; existing realm sessions revoked and " +
                removed.rowCount +
                " application sessions cleared",
        );
    } finally {
        await pool.end();
    }
}
