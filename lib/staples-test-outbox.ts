import { randomUUID } from "node:crypto";
import { z } from "zod";
import { AccessDenied, requirePermission } from "./auth/permissions";
import type { AccountSession, AuthDatabase } from "./auth/session";
import { db } from "./db";
import { lockSandboxFulfillmentJob } from "./sandbox-fulfillment";
import {
    sendStaplesTestPurchaseOrder,
    type StaplesTestDispatchOptions,
} from "./staples-test-fulfillment";

const maxAttempts = 3;
type Job = {
    orderId: string;
    status: "pending" | "running" | "sent" | "needs_review" | "dead_letter";
    attempts: number;
    lastFailure: "pre_dispatch_failure" | "po_outcome_unknown" | null;
};

export async function stageStaplesTestDispatch(
    session: AccountSession,
    orderId: string,
    database?: AuthDatabase,
) {
    requirePermission(session, "sandbox-orders:fulfill");
    const id = z.uuid().parse(orderId);
    const client = await (database ?? db()).connect();
    try {
        await client.query("BEGIN");
        await lockSandboxFulfillmentJob(client, session.user.id, id, "Staples");
        await client.query(
            "INSERT INTO staples_test_dispatch_jobs(order_id) VALUES ($1) ON CONFLICT DO NOTHING",
            [id],
        );
        await client.query("COMMIT");
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

export async function processNextStaplesTestDispatch(
    session: AccountSession,
    options: StaplesTestDispatchOptions,
    database?: AuthDatabase,
) {
    requirePermission(session, "sandbox-orders:fulfill");
    const connection = database ?? db();
    const actor = await connection.query(
        "SELECT id FROM app_users WHERE id=$1 AND disabled_at IS NULL AND email_verified",
        [session.user.id],
    );
    if (!actor.rows.length) throw new AccessDenied();

    const token = randomUUID();
    const {
        rows: [claim],
    } = await connection.query<{ orderId: string; attempts: number }>(
        `WITH candidate AS (
            SELECT job.order_id FROM staples_test_dispatch_jobs job
            WHERE (job.status='pending' AND job.available_at<=now())
               OR (job.status='running' AND job.lease_until<=now())
               OR (job.status='needs_review' AND EXISTS (
                    SELECT 1 FROM staples_test_purchase_orders p
                    WHERE p.order_id=job.order_id AND p.status='received'
               ))
            ORDER BY job.available_at,job.order_id LIMIT 1 FOR UPDATE OF job SKIP LOCKED
        )
        UPDATE staples_test_dispatch_jobs job
        SET status='running', attempts=LEAST(job.attempts+1,$2::int+1),
            lease_token=$1, lease_until=now()+interval '1 minute'
        FROM candidate WHERE job.order_id=candidate.order_id
        RETURNING job.order_id AS "orderId",job.attempts`,
        [token, maxAttempts],
    );
    if (!claim) return null;

    try {
        if (claim.attempts <= maxAttempts)
            await sendStaplesTestPurchaseOrder(
                session,
                claim.orderId,
                options,
                connection,
                token,
            );
    } catch {
        // The durable PO, if present, is the evidence needed to decide whether retry is safe.
    }
    const {
        rows: [job],
    } = await connection.query<Job>(
        `WITH outcome AS (
            SELECT job.order_id,
                CASE WHEN po.status='received' THEN 'sent'
                     WHEN po.order_id IS NOT NULL THEN 'needs_review'
                     WHEN job.attempts >= $3 THEN 'dead_letter'
                     ELSE 'pending' END AS status
            FROM staples_test_dispatch_jobs job
            LEFT JOIN staples_test_purchase_orders po ON po.order_id=job.order_id
            WHERE job.order_id=$1 AND job.lease_token=$2
        )
        UPDATE staples_test_dispatch_jobs job
        SET status=outcome.status, lease_token=NULL, lease_until=NULL,
            available_at=CASE WHEN outcome.status='pending'
                              THEN now()+interval '30 seconds'*job.attempts
                              ELSE job.available_at END,
            last_failure=CASE WHEN outcome.status='sent' THEN NULL
                              WHEN outcome.status='needs_review' THEN 'po_outcome_unknown'
                              ELSE 'pre_dispatch_failure' END
        FROM outcome
        WHERE job.order_id=outcome.order_id AND job.lease_token=$2
        RETURNING job.order_id AS "orderId",job.status,job.attempts,job.last_failure AS "lastFailure"`,
        [claim.orderId, token, maxAttempts],
    );
    return job ?? null;
}
