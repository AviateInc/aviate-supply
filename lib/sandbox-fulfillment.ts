import { createHash } from "node:crypto";
import { z } from "zod";
import { AccessDenied, requirePermission } from "./auth/permissions";
import type { AccountSession, AuthDatabase } from "./auth/session";
import { db } from "./db";
import { SandboxOrderConflict } from "./sandbox-orders";

const uuid = z.uuid().transform((value) => value.toLowerCase());
const eventText = (maxLength: number) =>
    z
        .string()
        .trim()
        .min(1)
        .max(maxLength)
        .refine(
            (value) => value.isWellFormed() && !value.includes("\0"),
            "Use valid Unicode text without null characters.",
        );
const job = {
    orderId: uuid,
    supplier: z.enum(["Grainger", "Staples"]),
    eventId: uuid,
};
const eventSchema = z.discriminatedUnion("status", [
    z.strictObject({ ...job, status: z.literal("acknowledged") }),
    z.strictObject({
        ...job,
        status: z.literal("rejected"),
        reason: eventText(250),
    }),
    z.strictObject({
        ...job,
        status: z.literal("shipped"),
        carrier: eventText(80),
        trackingNumber: z
            .string()
            .trim()
            .regex(/^[a-zA-Z0-9-]{1,80}$/),
    }),
    z.strictObject({ ...job, status: z.literal("delivered") }),
]);
export type SandboxFulfillmentStatus = z.infer<typeof eventSchema>["status"];
export type SandboxSupplierStatus = SandboxFulfillmentStatus | "queued";
type EventRow = {
    event_id: string;
    request_hash: string;
    status: SandboxFulfillmentStatus;
    reason: string | null;
    carrier: string | null;
    tracking_number: string | null;
    recorded_at: Date;
};
const eventColumns =
    "event_id,request_hash,status,reason,carrier,tracking_number,recorded_at";
const previousStatus = {
    acknowledged: "queued",
    rejected: "queued",
    shipped: "acknowledged",
    delivered: "shipped",
} as const;

export function nextSandboxFulfillmentStatuses(status: SandboxSupplierStatus) {
    return (Object.keys(previousStatus) as SandboxFulfillmentStatus[]).filter(
        (next) => previousStatus[next] === status,
    );
}

export class SandboxFulfillmentNotFound extends Error {}

export async function lockSandboxFulfillmentJob(
    client: Pick<AuthDatabase, "query">,
    userId: string,
    orderId: string,
    supplier: string,
) {
    const actor = await client.query(
        "SELECT id FROM app_users WHERE id=$1 AND disabled_at IS NULL AND email_verified=true FOR SHARE",
        [userId],
    );
    if (!actor.rows.length) throw new AccessDenied();

    // Legacy events and package changes share this lock.
    const queued = await client.query(
        `SELECT j.order_id FROM sandbox_fulfillment_jobs j
         JOIN orders o ON o.id=j.order_id
         WHERE j.order_id=$1 AND j.supplier=$2 AND o.is_sandbox
         FOR UPDATE OF j`,
        [orderId, supplier],
    );
    if (!queued.rows.length)
        throw new SandboxFulfillmentNotFound(
            "This sandbox supplier job was not found.",
        );
}

export async function recordSandboxFulfillment(
    session: AccountSession,
    input: unknown,
    database?: AuthDatabase,
) {
    requirePermission(session, "sandbox-orders:fulfill");
    const command = eventSchema.parse(input);
    const { orderId, supplier, eventId, status } = command;
    const reason = command.status === "rejected" ? command.reason : null;
    const shipment = command.status === "shipped" ? command : null;
    const requestHash = createHash("sha256")
        .update(
            JSON.stringify([
                status,
                reason,
                shipment?.carrier,
                shipment?.trackingNumber,
            ]),
        )
        .digest("hex");
    const client = await (database ?? db()).connect();

    try {
        await client.query("BEGIN");
        await lockSandboxFulfillmentJob(
            client,
            session.user.id,
            orderId,
            supplier,
        );

        const { rows } = await client.query<EventRow>(
            `SELECT ${eventColumns} FROM sandbox_fulfillment_events
             WHERE order_id=$1 AND supplier=$2 ORDER BY sequence DESC`,
            [orderId, supplier],
        );
        const priorEvent = rows.find((row) => row.event_id === eventId);
        const latest = rows[0];
        let event: EventRow;
        if (priorEvent) {
            if (priorEvent.request_hash !== requestHash)
                throw new SandboxOrderConflict(
                    "This event ID was already used with different fulfillment details.",
                );
            event = priorEvent;
        } else {
            const currentStatus = latest?.status ?? "queued";
            if (currentStatus !== previousStatus[status])
                throw new SandboxOrderConflict(
                    `Cannot record ${status} while this supplier job is ${currentStatus}.`,
                );

            if (status === "shipped" || status === "delivered") {
                const packages = await client.query(
                    "SELECT 1 FROM sandbox_fulfillment_packages WHERE order_id=$1 AND supplier=$2 LIMIT 1",
                    [orderId, supplier],
                );
                if (packages.rows.length)
                    throw new SandboxOrderConflict(
                        "Record shipment updates on the individual packages.",
                    );
            }

            const carrier = shipment?.carrier ?? latest?.carrier ?? null;
            const trackingNumber =
                shipment?.trackingNumber ?? latest?.tracking_number ?? null;
            const inserted = await client.query<EventRow>(
                `INSERT INTO sandbox_fulfillment_events
                 (order_id,supplier,event_id,request_hash,actor_id,status,reason,carrier,tracking_number)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING ${eventColumns}`,
                [
                    orderId,
                    supplier,
                    eventId,
                    requestHash,
                    session.user.id,
                    status,
                    reason,
                    carrier,
                    trackingNumber,
                ],
            );
            event = inserted.rows[0];
        }

        await client.query("COMMIT");
        return {
            orderId,
            supplier,
            eventId: event.event_id,
            status: event.status,
            currentStatus: priorEvent ? latest.status : event.status,
            reason: event.reason,
            carrier: event.carrier,
            trackingNumber: event.tracking_number,
            recordedAt: event.recorded_at,
            replayed: Boolean(priorEvent),
        };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}
