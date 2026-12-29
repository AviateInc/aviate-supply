import { Pool } from "pg";
import { readStaplesExhibit, stageStaplesExhibit } from "./lib/staples-catalog";

async function main() {
    const [path, mode, ...extra] = process.argv.slice(2);
    if (
        !path ||
        !/\.xlsx$/i.test(path) ||
        (mode && mode !== "--stage") ||
        extra.length
    )
        throw new Error(
            "Usage: npm run staples:catalog -- <workbook.xlsx> [--stage]",
        );
    if (mode && !process.env.DATABASE_URL)
        throw new Error(
            "Set DATABASE_URL to the intended commerce database before staging.",
        );

    const workbook = await readStaplesExhibit(path);
    const base = {
        sheet: workbook.sheetName,
        effectiveOn: workbook.effectiveOn,
    };
    if (!mode) {
        console.log(
            JSON.stringify({ ...base, summary: workbook.summary }, null, 2),
        );
        return;
    }
    const pool = new Pool({
        connectionString: process.env.DATABASE_URL,
        connectionTimeoutMillis: 3000,
    });
    try {
        const result = await stageStaplesExhibit(workbook, pool);
        console.log(JSON.stringify({ ...base, ...result }, null, 2));
    } catch (error) {
        const code =
            error instanceof Error && "code" in error ? String(error.code) : "";
        throw new Error(
            `Staples catalog staging failed${/^[a-z0-9_]+$/i.test(code) ? ` (${code})` : ""}.`,
        );
    } finally {
        await pool.end();
    }
}

void main().catch((error: unknown) => {
    console.error(
        error instanceof Error
            ? error.message
            : "Staples catalog import failed.",
    );
    process.exitCode = 1;
});
