import { createHash } from "node:crypto";
import { z } from "zod";
import type { PoolClient } from "pg";
import { db } from "./db";
import type { AccountSession, AuthDatabase } from "./auth/session";
import { AccessDenied } from "./auth/permissions";
import { cartProducts } from "./catalog";
import { cartIssues, priceCart } from "./cart";
import { readLockedCart } from "./saved-cart";
import { checkoutPriceHash } from "./sandbox-orders";
import { shoppingMode } from "./shopping-list";
import {
    organizationPurchaseCommand,
    type PurchaseCommand,
    type dimensionKinds,
} from "./organization-purchasing-input";

type Client = Pick<PoolClient, "query">;
type Role = "buyer" | "approver" | "organization-admin";
type Dimension = {
    id: string;
    kind: (typeof dimensionKinds)[number];
    name: string;
    code: string;
    active: boolean;
};
type Policy = {
    approverId: string;
    limitCents: number;
    revision: number;
    approverName: string;
};
type Requisition = {
    id: string;
    title: string;
    version: number;
    submittedBy: string;
    submitterName: string;
    submittedAt: Date;
    approverId: string;
    approverName: string;
    previousId: string | null;
    subtotalCents: number;
    status: "pending" | "approved" | "rejected";
    catalogMode: "demo" | "live";
    routeAvailable: boolean;
    revised: boolean;
    orderId: string | null;
};
type RequisitionDetail = Requisition & {
    note: string;
    lines: {
        sku: string;
        productId: string;
        name: string;
        supplier: string;
        category: string;
        unit: string;
        quantity: number;
        unitCents: number;
    }[];
    dimensions: Dimension[];
    policyLimitCents: number;
};
type Event = {
    action: "approved" | "rejected" | "rerouted";
    actorName: string;
    approverName: string | null;
    note: string;
    createdAt: Date;
};

export class PurchasingConflict extends Error {}

export async function withPurchasingAccess<T>(
    session: AccountSession | null,
    organizationId: string,
    write: boolean,
    run: (
        client: Client,
        actor: string,
        roles: Role[],
        name: string,
    ) => Promise<T>,
    database: AuthDatabase,
) {
    if (!session || !z.uuid().safeParse(organizationId).success)
        throw new AccessDenied();
    const actor = session.user.id;
    const client = await database.connect();
    try {
        await client.query("BEGIN");
        const user = await client.query(
            "SELECT id FROM app_users WHERE id=$1 AND disabled_at IS NULL AND email_verified FOR SHARE",
            [actor],
        );
        if (!user.rows.length) throw new AccessDenied();
        // Membership and invitation writers take the same organization lock.
        const {
            rows: [org],
        } = await client.query<{ name: string }>(
            `SELECT name FROM organizations WHERE id=$1 FOR ${write ? "UPDATE" : "SHARE"}`,
            [organizationId],
        );
        if (!org) throw new AccessDenied();
        const roles = (
            await client.query<{ role: Role }>(
                "SELECT role FROM organization_memberships WHERE organization_id=$1 AND user_id=$2",
                [organizationId, actor],
            )
        ).rows.map(({ role }) => role);
        if (!roles.length) throw new AccessDenied();
        const result = await run(client, actor, roles, org.name);
        await client.query("COMMIT");
        return result;
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

async function policyFor(client: Client, organizationId: string) {
    return (
        (
            await client.query<Policy>(
                `SELECT p.approver_id AS "approverId",u.display_name AS "approverName",p.limit_cents::float8 AS "limitCents",p.revision
         FROM organization_purchasing_policies p JOIN app_users u ON u.id=p.approver_id WHERE p.organization_id=$1`,
                [organizationId],
            )
        ).rows[0] ?? null
    );
}

const allowedApprover = `SELECT u.id,u.display_name AS name FROM organization_memberships m JOIN app_users u ON u.id=m.user_id
    WHERE m.organization_id=$1 AND m.role='approver' AND u.disabled_at IS NULL AND u.email_verified`;
async function requireApprover(
    client: Client,
    organizationId: string,
    user: string,
) {
    const { rows } = await client.query(allowedApprover + " AND u.id=$2", [
        organizationId,
        user,
    ]);
    if (!rows.length)
        throw new PurchasingConflict(
            "Choose an active approver from this organization.",
        );
}

async function pricedCart(
    client: Client,
    userId: string,
    organizationId: string,
) {
    const mode = shoppingMode();
    const cart = await readLockedCart(client, userId, mode);
    const products = await cartProducts(
        cart.items.map(({ id }) => id),
        { userId, organizationId },
        client,
    );
    const priced =
        cart.items.length && !cartIssues(cart.items, products).length
            ? priceCart(cart.items, products)
            : null;
    return { cart, priced, mode };
}

// The original assignment is part of the immutable snapshot; reassignment is an event.
const routeId = "COALESCE(assignment.approver_id,r.approver_id)";
const status = "COALESCE(decision.action,'pending')";
const routeAvailable = `EXISTS (SELECT 1 FROM organization_memberships m JOIN app_users u ON u.id=m.user_id
    WHERE m.organization_id=r.organization_id AND m.role='approver' AND m.user_id=${routeId}
      AND u.disabled_at IS NULL AND u.email_verified)`;
const joins = `FROM organization_requisitions r
    JOIN app_users submitter ON submitter.id=r.submitted_by
    LEFT JOIN LATERAL (
        SELECT approver_id FROM organization_requisition_events
        WHERE requisition_id=r.id AND action='rerouted' ORDER BY sequence DESC LIMIT 1
    ) assignment ON true
    LEFT JOIN organization_requisition_events decision ON decision.requisition_id=r.id AND decision.action IN ('approved','rejected')
    JOIN app_users approver ON approver.id=${routeId}
    LEFT JOIN organization_requisition_orders linked ON linked.requisition_id=r.id`;
const fields = `r.id,r.title,r.version,r.submitted_at AS "submittedAt",r.submitted_by AS "submittedBy",
    submitter.display_name AS "submitterName", ${routeId} AS "approverId",approver.display_name AS "approverName",
    r.previous_id AS "previousId",r.catalog_mode AS "catalogMode",r.subtotal_cents::float8 AS "subtotalCents",
    linked.order_id AS "orderId",
    ${status} AS status,${routeAvailable} AS "routeAvailable",
    EXISTS (SELECT 1 FROM organization_requisitions new WHERE new.previous_id=r.id) AS revised`;

export async function organizationPurchasing(
    session: AccountSession | null,
    organizationId: string,
    requestedId?: string,
    requestedPage = 1,
    database: AuthDatabase = db(),
) {
    return withPurchasingAccess(
        session,
        organizationId,
        false,
        async (client, actor, roles, organizationName) => {
            const administer = roles.includes("organization-admin");
            const approve = roles.includes("approver");
            const buy = roles.includes("buyer");
            const access = `WHERE r.organization_id=$1 AND ($3 OR r.submitted_by=$2 OR ($4 AND ${routeId}=$2))`;
            const bindings = [organizationId, actor, administer, approve];
            const page =
                Number.isSafeInteger(requestedPage) && requestedPage > 0
                    ? Math.min(requestedPage, 10000)
                    : 1;
            const { rows } = await client.query<Requisition>(
                `SELECT ${fields} ${joins} ${access} ORDER BY r.submitted_at DESC,r.id DESC LIMIT 26 OFFSET $5`,
                [...bindings, 25 * (page - 1)],
            );
            let detail: RequisitionDetail | undefined;
            let events: Event[] = [];
            if (requestedId) {
                if (!z.uuid().safeParse(requestedId).success)
                    throw new AccessDenied();
                detail = (
                    await client.query<RequisitionDetail>(
                        `SELECT ${fields},r.note,r.lines,r.dimensions,r.policy_limit_cents::float8 AS "policyLimitCents"
                 ${joins} ${access} AND r.id=$5`,
                        [...bindings, requestedId],
                    )
                ).rows[0];
                if (!detail) throw new AccessDenied();
                if (
                    detail.previousId &&
                    !administer &&
                    detail.submittedBy !== actor
                ) {
                    const {
                        rows: [previous],
                    } = await client.query(
                        `SELECT r.id ${joins} ${access} AND r.id=$5`,
                        [...bindings, detail.previousId],
                    );
                    if (!previous) detail.previousId = null;
                }
                events = (
                    await client.query<Event>(
                        `SELECT e.action,actor.display_name AS "actorName",approver.display_name AS "approverName",
                 e.note,e.created_at AS "createdAt" FROM organization_requisition_events e
                 JOIN app_users actor ON actor.id=e.actor_id LEFT JOIN app_users approver ON approver.id=e.approver_id
                 WHERE e.requisition_id=$1 ORDER BY e.sequence`,
                        [detail.id],
                    )
                ).rows;
            }

            const {
                rows: [requests],
            } = await client.query<{
                open: number;
                approved: number;
                rejected: number;
                blocked: number;
                awaitingYou: number;
            }>(
                `SELECT count(*) FILTER (WHERE decision.action IS NULL)::int AS open,
              count(*) FILTER (WHERE decision.action='approved')::int AS approved,
              count(*) FILTER (WHERE decision.action='rejected')::int AS rejected,
              count(*) FILTER (WHERE decision.action IS NULL AND NOT ${routeAvailable})::int AS blocked,
              count(*) FILTER (WHERE decision.action IS NULL AND $4 AND ${routeId}=$2)::int AS "awaitingYou"
              ${joins} ${access}`,
                bindings,
            );
            const {
                rows: [orders],
            } = await client.query<{
                count: number;
                spend: number;
                shippingExceptions: number;
            }>(
                `SELECT count(*)::int AS count,
              COALESCE(sum(o.subtotal_cents) FILTER (WHERE o.status NOT IN ('cancelled','pending_approval')),0)::float8 AS spend,
              count(*) FILTER (WHERE EXISTS (
                  SELECT 1 FROM sandbox_fulfillment_events e WHERE e.order_id=o.id AND e.status='rejected'
              ))::int AS "shippingExceptions"
              FROM orders o JOIN sandbox_order_details d ON d.order_id=o.id
              WHERE o.is_sandbox AND o.organization_id=$1 AND ($3 OR d.user_id=$2)`,
                [organizationId, actor, administer],
            );
            const { rows: recentOrders } = await client.query<{
                id: string;
                buyerId: string;
                createdAt: Date;
                subtotalCents: number;
                status: string;
            }>(
                `SELECT o.id,d.user_id AS "buyerId",o.created_at AS "createdAt",o.subtotal_cents::float8 AS "subtotalCents",o.status
              FROM orders o JOIN sandbox_order_details d ON d.order_id=o.id
              WHERE o.is_sandbox AND o.organization_id=$1 AND ($3 OR d.user_id=$2)
              ORDER BY o.created_at DESC,o.id DESC LIMIT 5`,
                [organizationId, actor, administer],
            );
            const dimensions = (
                await client.query<Dimension>(
                    `SELECT id,kind,code,name,active FROM organization_purchasing_dimensions
             WHERE organization_id=$1 AND ($2 OR active) ORDER BY kind,code`,
                    [organizationId, administer],
                )
            ).rows;
            const policy =
                administer || buy
                    ? await policyFor(client, organizationId)
                    : null;
            const approvers = administer
                ? (
                      await client.query<{ id: string; name: string }>(
                          allowedApprover + " ORDER BY u.display_name,u.id",
                          [organizationId],
                      )
                  ).rows
                : [];
            const cart = buy
                ? await pricedCart(client, actor, organizationId)
                : null;
            const preview = cart?.priced
                ? {
                      revision: cart.cart.revision,
                      priceHash: checkoutPriceHash(cart.priced.lines),
                      lines: cart.priced.lines.map(
                          ({ id, product, quantity, unitCents }) => ({
                              id,
                              name: product.name,
                              sku: product.sku,
                              supplier: product.supplier,
                              quantity,
                              unitCents,
                          }),
                      ),
                      subtotalCents: cart.priced.subtotalCents,
                      mode: cart.mode,
                  }
                : null;
            return {
                actor,
                organizationName,
                administer,
                approve,
                buy,
                requests,
                orders,
                recentOrders,
                requisitions: rows.slice(0, 25),
                detail,
                events,
                page,
                hasNext: rows.length > 25,
                dimensions,
                policy,
                approvers,
                preview,
            };
        },
        database,
    );
}

async function submitRequisition(
    client: Client,
    organizationId: string,
    actor: string,
    command: Extract<PurchaseCommand, { action: "submit" }>,
) {
    const hash = createHash("sha256")
        .update(
            JSON.stringify({
                ...command,
                dimensions: [...command.dimensions].sort(),
            }),
        )
        .digest("hex");
    const {
        rows: [existing],
    } = await client.query<{ request_hash: string }>(
        "SELECT request_hash FROM organization_requisitions WHERE id=$1 AND organization_id=$2 AND submitted_by=$3",
        [command.id, organizationId, actor],
    );
    if (existing) {
        if (existing.request_hash !== hash)
            throw new PurchasingConflict(
                "This submission ID belongs to a different request.",
            );
        return command.id;
    }

    let version = 1;
    if (command.previousId) {
        const {
            rows: [previous],
        } = await client.query<{ version: number }>(
            `SELECT r.version FROM organization_requisitions r
             JOIN organization_requisition_events e ON e.requisition_id=r.id AND e.action='rejected'
             WHERE r.id=$1 AND r.organization_id=$2 AND r.submitted_by=$3
               AND NOT EXISTS (SELECT 1 FROM organization_requisitions newer WHERE newer.previous_id=r.id)`,
            [command.previousId, organizationId, actor],
        );
        if (!previous)
            throw new PurchasingConflict(
                "Only your latest rejected submission can be revised.",
            );
        version = previous.version + 1;
    }

    const policy = await policyFor(client, organizationId);
    if (!policy)
        throw new PurchasingConflict(
            "Ask your organization administrator to set up purchasing limits and an approver.",
        );
    if (policy.revision !== command.policyRevision)
        throw new PurchasingConflict(
            "The purchasing policy changed. Refresh and review it before submitting.",
        );
    if (actor === policy.approverId)
        throw new PurchasingConflict(
            "Ask your organization administrator to designate a different approver for your submission.",
        );
    await requireApprover(client, organizationId, policy.approverId);
    const { cart, mode, priced } = await pricedCart(
        client,
        actor,
        organizationId,
    );
    if (
        cart.revision !== command.revision ||
        !priced ||
        checkoutPriceHash(priced.lines) !== command.priceHash
    )
        throw new PurchasingConflict(
            "The cart, available quantities or prices changed. Refresh the page and review your cart.",
        );
    if (priced.subtotalCents > policy.limitCents)
        throw new PurchasingConflict(
            "This cart exceeds your organization’s per-requisition limit.",
        );

    const { rows: dimensions } = await client.query<Dimension>(
        `SELECT id,kind,code,name,active FROM organization_purchasing_dimensions
         WHERE organization_id=$1 AND active AND id=ANY($2::uuid[]) ORDER BY kind`,
        [organizationId, command.dimensions],
    );
    if (
        dimensions.length !== command.dimensions.length ||
        new Set(dimensions.map(({ kind }) => kind)).size !== dimensions.length
    )
        throw new PurchasingConflict(
            "Select active departments, locations and cost centers from your organization.",
        );
    const lines = priced.lines.map(({ id, product, quantity, unitCents }) => ({
        productId: id,
        name: product.name,
        sku: product.sku,
        supplier: product.supplier,
        category: product.category,
        unit: product.unit,
        quantity,
        unitCents,
    }));
    await client.query(
        `INSERT INTO organization_requisitions(id,organization_id,submitted_by,approver_id,catalog_mode,previous_id,
             version,title,note,request_hash,price_hash,lines,dimensions,subtotal_cents,policy_limit_cents)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
        [
            command.id,
            organizationId,
            actor,
            policy.approverId,
            mode,
            command.previousId ?? null,
            version,
            command.title,
            command.note,
            hash,
            command.priceHash,
            JSON.stringify(lines),
            JSON.stringify(dimensions),
            priced.subtotalCents,
            policy.limitCents,
        ],
    );
    return command.id;
}

export async function changeOrganizationPurchasing(
    session: AccountSession | null,
    organizationId: string,
    input: unknown,
    database: AuthDatabase = db(),
) {
    const command = organizationPurchaseCommand.parse(input);
    return withPurchasingAccess(
        session,
        organizationId,
        true,
        async (client, actor, roles) => {
            const administer = roles.includes("organization-admin");
            if (command.action === "submit") {
                if (!roles.includes("buyer")) throw new AccessDenied();
                return submitRequisition(
                    client,
                    organizationId,
                    actor,
                    command,
                );
            }
            if (command.action === "dimension") {
                if (!administer) throw new AccessDenied();
                const result = await client.query(
                    `INSERT INTO organization_purchasing_dimensions(id,organization_id,kind,code,name,active)
                 VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (id) DO UPDATE SET code=$4,name=$5,active=$6
                 WHERE organization_purchasing_dimensions.organization_id=$2 AND organization_purchasing_dimensions.kind=$3
                 RETURNING id`,
                    [
                        command.id,
                        organizationId,
                        command.kind,
                        command.code,
                        command.name,
                        command.active,
                    ],
                );
                if (!result.rows.length) throw new AccessDenied();
                return null;
            }
            if (command.action === "policy") {
                if (!administer) throw new AccessDenied();
                await requireApprover(
                    client,
                    organizationId,
                    command.approverId,
                );
                const previous = await policyFor(client, organizationId);
                if ((previous?.revision ?? 0) !== command.revision)
                    throw new PurchasingConflict(
                        "Purchasing settings changed. Refresh and review them.",
                    );
                await client.query(
                    `INSERT INTO organization_purchasing_policies(organization_id,limit_cents,approver_id)
                 VALUES ($1,$2,$3) ON CONFLICT(organization_id) DO UPDATE SET
                 limit_cents=$2,approver_id=$3,revision=organization_purchasing_policies.revision+1`,
                    [organizationId, command.limitCents, command.approverId],
                );
                return null;
            }

            const reroute = command.action === "reroute";
            const action = reroute
                ? "rerouted"
                : command.action === "approve"
                  ? "approved"
                  : "rejected";
            const newApprover = reroute ? command.approverId : null;
            if (reroute ? !administer : !roles.includes("approver"))
                throw new AccessDenied();
            const {
                rows: [request],
            } = await client.query<
                Pick<Requisition, "submittedBy" | "approverId" | "status">
            >(
                `SELECT r.submitted_by AS "submittedBy",${routeId} AS "approverId",${status} AS status
             ${joins} WHERE r.organization_id=$1 AND r.id=$2`,
                [organizationId, command.requisitionId],
            );
            if (
                !request ||
                (!reroute &&
                    (request.approverId !== actor ||
                        request.submittedBy === actor))
            )
                throw new AccessDenied();
            const {
                rows: [replay],
            } = await client.query<{
                requisition_id: string;
                actor_id: string;
                action: string;
                approver_id: string | null;
                note: string;
            }>(
                `SELECT requisition_id,actor_id,action,approver_id,note FROM organization_requisition_events
             WHERE id=$1 AND requisition_id=$2`,
                [command.id, command.requisitionId],
            );
            if (replay) {
                if (
                    replay.actor_id !== actor ||
                    replay.action !== action ||
                    replay.approver_id !== newApprover ||
                    replay.note !== command.note
                )
                    throw new PurchasingConflict(
                        "This action ID belongs to a different request.",
                    );
                return command.requisitionId;
            }
            if (request.status !== "pending")
                throw new PurchasingConflict(
                    "This requisition already has a decision.",
                );
            if (command.action === "reject" && !command.note)
                throw new PurchasingConflict("Enter a reason for rejection.");
            if (newApprover) {
                if (request.submittedBy === newApprover)
                    throw new PurchasingConflict(
                        "A buyer cannot approve their own requisition.",
                    );
                await requireApprover(client, organizationId, newApprover);
            }
            await client.query(
                `INSERT INTO organization_requisition_events(id,requisition_id,actor_id,action,approver_id,note)
             VALUES($1,$2,$3,$4,$5,$6)`,
                [
                    command.id,
                    command.requisitionId,
                    actor,
                    action,
                    newApprover,
                    command.note,
                ],
            );
            return command.requisitionId;
        },
        database,
    );
}
