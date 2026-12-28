import { readFile, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { Pool } from "pg";

async function main() {
    if (!process.env.DATABASE_URL)
        throw new Error("Set DATABASE_URL before running migrations");
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    const client = await pool.connect();
    const applied: string[] = [];

    try {
        await client.query("BEGIN");
        await client.query("SELECT pg_advisory_xact_lock(650052026)");
        await client.query(
            "CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())",
        );

        for (const name of (await readdir(new URL("../db/", import.meta.url)))
            .filter((f) => f.endsWith(".sql"))
            .sort()) {
            const sql = await readFile(
                new URL(`../db/${name}`, import.meta.url),
                "utf8",
            );
            const checksum = createHash("sha256").update(sql).digest("hex");
            const existing = await client.query(
                "SELECT checksum FROM schema_migrations WHERE name=$1",
                [name],
            );

            if (existing.rowCount) {
                if (existing.rows[0].checksum !== checksum)
                    throw new Error(`Applied migration was changed: ${name}`);
                continue;
            }

            await client.query(sql);
            await client.query(
                "INSERT INTO schema_migrations (name,checksum) VALUES ($1,$2)",
                [name, checksum],
            );
            applied.push(name);
        }

        await client.query("COMMIT");
    } catch (e) {
        await client.query("ROLLBACK");
        throw e;
    } finally {
        client.release();
        await pool.end();
    }
    for (const name of applied) console.log(`Applied ${name}`);
}

main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
});
