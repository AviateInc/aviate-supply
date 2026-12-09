import { loadEnvFile } from "node:process";
import { fileURLToPath } from "node:url";
import { db } from "../lib/db";
import { cleanupAuthState } from "../lib/auth/backchannel";

async function main() {
    try {
        loadEnvFile(fileURLToPath(new URL("../.env.local", import.meta.url)));
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    const pool = db();
    try {
        const removed = await cleanupAuthState(pool);
        console.log(
            "Removed expired/disabled account sessions:",
            removed.sessions,
        );
        console.log("Removed expired logout event receipts:", removed.events);
    } finally {
        await pool.end();
    }
}
main().catch(() => {
    console.error(
        "Authentication cleanup failed. Verify the database connection and applied migrations.",
    );
    process.exitCode = 1;
});
