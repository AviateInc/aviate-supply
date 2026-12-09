import { db } from "@/lib/db";

export const dynamic = "force-dynamic";
export async function GET() {
    let database = "not configured";

    if (process.env.DATABASE_URL) {
        try {
            await db().query("SELECT 1");
            database = "connected";
        } catch {
            database = "unavailable";
        }
    }

    return Response.json(
        {
            service: "aviate-supply",
            catalog: process.env.CATALOG_MODE === "live" ? "live" : "demo",
            database,
            checkout: "demo only",
            punchout: "sandbox only",
        },
        {
            status: database === "unavailable" ? 503 : 200,
            headers: { "Cache-Control": "no-store" },
        },
    );
}
