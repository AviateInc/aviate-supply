import { test } from "node:test";
import assert from "node:assert/strict";
import {
    mkdtemp,
    mkdir,
    readFile,
    copyFile,
    writeFile,
    rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify, parseEnv } from "node:util";
import { execFile } from "node:child_process";

const execute = promisify(execFile);

test("local identity setup preserves configuration and never prints generated secrets", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "aviate-auth-setup-"));
    const script = path.join(directory, "scripts", "setup-auth.mjs");
    await mkdir(path.dirname(script));
    await copyFile(
        new URL("../scripts/setup-auth.mjs", import.meta.url),
        script,
    );
    try {
        const dryRun = await execute(process.execPath, [script, "--check"]);
        assert.ok(dryRun.stdout.includes("not prepared"));
        await assert.rejects(readFile(path.join(directory, ".env"), "utf8"));
        await writeFile(
            path.join(directory, ".env"),
            "AUTH_ENABLED=false\nPOSTGRES_PASSWORD=existing-fixture-database-password\n",
        );
        const first = await execute(process.execPath, [script]);
        const dockerText = await readFile(path.join(directory, ".env"), "utf8");
        const localText = await readFile(
            path.join(directory, ".env.local"),
            "utf8",
        );
        const docker = parseEnv(dockerText),
            local = parseEnv(localText);
        assert.ok(docker.AUTH_SECRET);
        assert.ok(docker.KEYCLOAK_ADMIN_PASSWORD);
        assert.ok(docker.KEYCLOAK_CLIENT_SECRET);
        assert.ok(local.KEYCLOAK_CLIENT_SECRET);
        assert.equal(docker.AUTH_ENABLED, "true");
        assert.equal(local.AUTH_ENABLED, "true");
        assert.equal(
            docker.POSTGRES_PASSWORD,
            "existing-fixture-database-password",
        );
        assert.equal(docker.AUTH_SECRET, local.AUTH_SECRET);
        assert.equal(
            docker.KEYCLOAK_CLIENT_SECRET,
            local.KEYCLOAK_CLIENT_SECRET,
        );
        assert.ok(docker.AUTH_SECRET.length >= 43);
        assert.ok(!first.stdout.includes(docker.AUTH_SECRET));
        assert.ok(!first.stdout.includes(docker.KEYCLOAK_ADMIN_PASSWORD));
        await execute(process.execPath, [script]);
        assert.equal(
            await readFile(path.join(directory, ".env"), "utf8"),
            dockerText,
        );
        assert.equal(
            await readFile(path.join(directory, ".env.local"), "utf8"),
            localText,
        );
        await writeFile(
            path.join(directory, ".env.local"),
            localText.replace(
                local.KEYCLOAK_CLIENT_SECRET,
                "conflicting-fixture-client-secret",
            ),
        );
        const beforeConflict = await readFile(
            path.join(directory, ".env.local"),
            "utf8",
        );
        await assert.rejects(execute(process.execPath, [script]));
        assert.equal(
            await readFile(path.join(directory, ".env"), "utf8"),
            dockerText,
        );
        assert.equal(
            await readFile(path.join(directory, ".env.local"), "utf8"),
            beforeConflict,
        );
    } finally {
        // This directory is the exact mkdtemp result created by this test.
        const target = path.resolve(directory);
        assert.ok(target.startsWith(path.resolve(tmpdir()) + path.sep));
        assert.ok(path.basename(target).startsWith("aviate-auth-setup-"));
        await rm(target, { recursive: true, force: true });
    }
});
