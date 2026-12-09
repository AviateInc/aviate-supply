import { Pool } from "pg";

const globals = globalThis as unknown as { supplyPool?: Pool };

export function db() {
    if (!process.env.DATABASE_URL)
        throw new Error("PostgreSQL is not configured");

    return (globals.supplyPool ??= new Pool({
        connectionString: process.env.DATABASE_URL,
        max: 10,
        connectionTimeoutMillis: 3000,
        statement_timeout: 5000,
    }));
}
