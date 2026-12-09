import { z } from "zod";
import { cookies } from "next/headers";
import { createHash } from "node:crypto";
import { db } from "./db";

const configSchema = z.array(
    z.object({
        id: z.string(),
        name: z.string(),
        fromDomain: z.string(),
        fromIdentity: z.string(),
        senderDomain: z.string(),
        senderIdentity: z.string(),
        secret: z.string().min(24),
        toDomain: z.string(),
        toIdentity: z.string(),
        returnUrls: z.array(z.url()).min(1),
    }),
);

export function buyers() {
    return configSchema.parse(
        JSON.parse(process.env.PUNCHOUT_BUYERS_JSON || "[]"),
    );
}

export function sandboxEnabled() {
    return (
        process.env.PUNCHOUT_SANDBOX_ENABLED === "true" &&
        process.env.CATALOG_MODE !== "live" &&
        !!process.env.DATABASE_URL
    );
}

export const hashToken = (token: string) =>
    createHash("sha256").update(token).digest("hex");

export async function punchoutSession() {
    if (!sandboxEnabled()) return null;
    const token = (await cookies()).get("aviate-punchout")?.value;

    if (!token) return null;
    const result = await db().query(
        "SELECT * FROM punchout_sessions WHERE token_hash=$1 AND launched_at IS NOT NULL AND expires_at>now() AND returned_at IS NULL",
        [hashToken(token)],
    );
    return result.rows[0] || null;
}
