import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { waitFor, withDisposablePostgres } from "./lib/benchmark";

const runFile = promisify(execFile);
const originalMigrations = new URL("../db/", import.meta.url);
const migrationLock = 650052026;
const recoveredSql = `ALTER TABLE migration_recovery_probe ADD COLUMN recovery_status text;
INSERT INTO migration_recovery_probe(id,recovery_status) VALUES (1,'recovered');`;

async function main() {
    // A disposable copy under node_modules lets the unmodified CLI resolve pg and tsx.
    const workspace = await mkdtemp(
        fileURLToPath(
            new URL("../node_modules/.migration-recovery-", import.meta.url),
        ),
    );
    try {
        const migrations = join(workspace, "db");
        const runner = join(workspace, "scripts", "migrate.ts");
        await mkdir(join(workspace, "scripts"));
        await cp(new URL("migrate.ts", import.meta.url), runner);
        await cp(originalMigrations, migrations, { recursive: true });
        const baselineFiles = (await readdir(migrations))
            .filter((file) => file.endsWith(".sql"))
            .sort();
        const latest = Number(baselineFiles.at(-1)?.split("-")[0]);
        assert.ok(Number.isSafeInteger(latest) && latest < 998);
        const fixture = `${String(latest + 1).padStart(3, "0")}-recovery-probe.sql`;
        const failing = `${String(latest + 2).padStart(3, "0")}-recovery-followup.sql`;

        await withDisposablePostgres(
            "migration-recovery",
            async (db, databaseUrl) => {
                const migrate = () =>
                    runFile(process.execPath, ["--import", "tsx", runner], {
                        env: { ...process.env, DATABASE_URL: databaseUrl },
                        timeout: 30_000,
                        windowsHide: true,
                    });
                const ledger = async () =>
                    (
                        await db.query<{
                            name: string;
                            checksum: string;
                            applied_at: string;
                        }>(
                            "SELECT name,checksum,applied_at::text FROM schema_migrations ORDER BY name",
                        )
                    ).rows;
                const readOrganization = async () =>
                    (
                        await db.query<{ name: string }>(
                            "SELECT name FROM organizations WHERE id=$1",
                            [organization],
                        )
                    ).rows[0]?.name;

                await migrate();
                const baseline = await ledger();
                assert.deepEqual(
                    baseline.map(({ name }) => name),
                    baselineFiles,
                );
                const {
                    rows: [{ id: organization }],
                } = await db.query<{ id: string }>(
                    "INSERT INTO organizations(name,kind) VALUES ('Migration recovery fixture','customer') RETURNING id",
                );

                await writeFile(
                    join(migrations, fixture),
                    `CREATE TABLE migration_recovery_probe (id integer PRIMARY KEY);
UPDATE organizations SET name='Temporary migration change' WHERE id='${organization}';`,
                );
                await writeFile(
                    join(migrations, failing),
                    `${recoveredSql}
SELECT * FROM migration_recovery_missing;`,
                );

                const failure = await migrate().then(
                    () => null,
                    (error: unknown) => error,
                );
                assert.ok(
                    failure instanceof Error &&
                        "code" in failure &&
                        "stdout" in failure &&
                        "stderr" in failure,
                );
                assert.equal(failure.code, 1);
                assert.match(
                    String(failure.stderr),
                    /migration_recovery_missing/,
                );
                assert.doesNotMatch(String(failure.stdout), /Applied/);
                assert.deepEqual(await ledger(), baseline);
                assert.equal(
                    (
                        await db.query(
                            "SELECT to_regclass('public.migration_recovery_probe') AS probe",
                        )
                    ).rows[0].probe,
                    null,
                );
                assert.equal(
                    await readOrganization(),
                    "Migration recovery fixture",
                );
                console.log(
                    "PASS a failed migration rolls back schema, data, and ledger writes",
                );

                await writeFile(join(migrations, failing), recoveredSql);
                const blocker = await db.connect();
                let reruns;
                try {
                    await blocker.query("BEGIN");
                    await blocker.query(
                        "SELECT pg_advisory_xact_lock($1::bigint)",
                        [migrationLock],
                    );
                    reruns = Promise.allSettled([migrate(), migrate()]);
                    await waitFor(async () => {
                        const {
                            rows: [locks],
                        } = await blocker.query<{ waiting: number }>(
                            `SELECT count(*)::int AS waiting FROM pg_locks
                             WHERE locktype='advisory' AND database=(SELECT oid FROM pg_database WHERE datname=current_database())
                               AND classid=0 AND objid=$1::oid AND objsubid=1 AND NOT granted`,
                            [migrationLock],
                        );
                        return locks.waiting === 2;
                    }, "both migration runners to wait on the advisory lock");
                } finally {
                    try {
                        await blocker.query("ROLLBACK");
                    } finally {
                        blocker.release();
                    }
                }
                const appliedLines = (await reruns).flatMap((result) => {
                    if (result.status === "rejected") throw result.reason;
                    return result.value.stdout
                        .trim()
                        .split(/\r?\n/)
                        .filter(Boolean);
                });
                assert.deepEqual(appliedLines, [
                    `Applied ${fixture}`,
                    `Applied ${failing}`,
                ]);
                const recovered = await ledger();
                assert.deepEqual(recovered.slice(0, baseline.length), baseline);
                assert.deepEqual(
                    recovered.slice(baseline.length).map(({ name }) => name),
                    [fixture, failing],
                );
                assert.equal(
                    recovered.at(-1)?.checksum,
                    createHash("sha256").update(recoveredSql).digest("hex"),
                );
                assert.deepEqual(
                    (
                        await db.query(
                            "SELECT id,recovery_status FROM migration_recovery_probe",
                        )
                    ).rows,
                    [{ id: 1, recovery_status: "recovered" }],
                );
                assert.equal(
                    await readOrganization(),
                    "Temporary migration change",
                );
                assert.equal((await migrate()).stdout, "");
                assert.deepEqual(await ledger(), recovered);
                console.log(
                    "PASS corrected concurrent reruns apply once and replay leaves the ledger unchanged",
                );

                await writeFile(
                    join(migrations, failing),
                    `${recoveredSql}\n-- Changed after application\n`,
                );
                await assert.rejects(migrate(), {
                    code: 1,
                    stderr: `Applied migration was changed: ${failing}\n`,
                });
                assert.deepEqual(await ledger(), recovered);
                assert.deepEqual(
                    (
                        await db.query(
                            "SELECT id,recovery_status FROM migration_recovery_probe",
                        )
                    ).rows,
                    [{ id: 1, recovery_status: "recovered" }],
                );
                console.log(
                    "PASS a change to an applied migration is rejected",
                );
            },
        );
    } finally {
        await rm(workspace, { recursive: true, force: true });
    }
}

void main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
