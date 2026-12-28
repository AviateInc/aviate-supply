import { createHash } from "node:crypto";
import { errors } from "jose";
import { z } from "zod";
import { decryptAuth, encryptAuth } from "./auth/crypto";
import { AccessDenied, requirePermission } from "./auth/permissions";
import type { AccountSession, AuthDatabase } from "./auth/session";
import { cartSchema, priceCart } from "./cart";
import { db } from "./db";
import { demoProductsById } from "./demo-catalog";
import type { Product } from "./products";
import { organizationOrderApproval } from "./organization-order-approval";
import {
    approvedOrganizationAddress,
    destinationPolicy,
} from "./organization-destinations";

const orderCommand = z
    .object({
        requestId: z.uuid().transform((id) => id.toLowerCase()),
        addressId: z.uuid().transform((id) => id.toLowerCase()),
        addressRevision: z.number().int().min(1).max(2_147_483_647),
        expectedSubtotalCents: z.number().int().nonnegative(),
        items: cartSchema,
    })
    .strict();

const billingSelection = z
    .object({
        id: z.uuid().transform((id) => id.toLowerCase()),
        revision: z.number().int().min(1).max(2_147_483_647),
    })
    .strict();

const checkoutReview = orderCommand.extend({
    ownerId: z.uuid(),
    cartRevision: z.number().int().nonnegative(),
    organizationId: z.uuid().nullable(),
    priceHash: z.string().regex(/^[a-f0-9]{64}$/),
    requisitionId: z.uuid().optional(),
    destinationPolicyRevision: z.number().int().positive().optional(),
    billingAddress: billingSelection.optional(),
});
const reviewPurpose = "sandbox-checkout-review";

export function checkoutPriceHash(
    lines: ReturnType<typeof priceCart>["lines"],
) {
    return createHash("sha256")
        .update(
            JSON.stringify(
                [...lines]
                    .sort((a, b) => a.id.localeCompare(b.id, "en"))
                    .map(({ id, quantity, unitCents }) => [
                        id,
                        quantity,
                        unitCents,
                    ]),
            ),
        )
        .digest("hex");
}

export async function sealSandboxReview(
    review: z.infer<typeof checkoutReview> & {
        billingAddress: z.infer<typeof billingSelection>;
    },
    secret: string,
) {
    return encryptAuth(
        { review: checkoutReview.parse(review) },
        secret,
        reviewPurpose,
        1800,
    );
}

export class SandboxOrderConflict extends Error {}

export function sandboxOrdersEnabled() {
    return (
        process.env.SANDBOX_ORDERS_ENABLED === "true" &&
        process.env.CATALOG_MODE === "demo"
    );
}

export async function createSandboxOrder(
    session: AccountSession,
    input: unknown,
    database?: AuthDatabase,
) {
    requirePermission(session, "sandbox-orders:create");
    return persistSandboxOrder(session, orderCommand.parse(input), database);
}

export async function confirmSandboxCheckout(
    session: AccountSession,
    token: string,
    secret: string,
    database?: AuthDatabase,
) {
    let payload;
    let expired = false;
    try {
        payload = await decryptAuth(token, secret, reviewPurpose);
    } catch (error) {
        if (!(error instanceof errors.JWTExpired))
            throw new SandboxOrderConflict(
                "This checkout review is invalid. Review your cart again.",
            );
        payload = error.payload;
        expired = true;
    }
    const parsed = checkoutReview.safeParse(payload.review);
    if (!parsed.success)
        throw new SandboxOrderConflict(
            "This checkout review is invalid. Review your cart again.",
        );
    const review = parsed.data;
    if (review.ownerId !== session.user.id) throw new AccessDenied();
    return persistSandboxOrder(session, review, database, {
        ...review,
        expired,
    });
}

async function persistSandboxOrder(
    session: AccountSession,
    input: z.infer<typeof orderCommand>,
    database?: AuthDatabase,
    checkout?: {
        cartRevision: number;
        organizationId: string | null;
        priceHash: string;
        requisitionId?: string;
        destinationPolicyRevision?: number;
        expired: boolean;
        billingAddress?: z.infer<typeof billingSelection>;
    },
) {
    const {
        requestId,
        addressId,
        addressRevision,
        expectedSubtotalCents,
        items,
    } = input;
    const sortedItems = [...items].sort((a, b) =>
        a.id.localeCompare(b.id, "en"),
    );
    const requestHash = createHash("sha256")
        .update(
            JSON.stringify([
                addressId,
                addressRevision,
                expectedSubtotalCents,
                sortedItems,
                ...(checkout
                    ? [
                          checkout.cartRevision,
                          checkout.organizationId,
                          checkout.priceHash,
                          ...(checkout.requisitionId
                              ? [checkout.requisitionId]
                              : []),
                          ...(checkout.billingAddress
                              ? [
                                    checkout.billingAddress.id,
                                    checkout.billingAddress.revision,
                                ]
                              : []),
                          ...(checkout.destinationPolicyRevision
                              ? [
                                    {
                                        destinationPolicyRevision:
                                            checkout.destinationPolicyRevision,
                                    },
                                ]
                              : []),
                      ]
                    : []),
            ]),
        )
        .digest("hex");
    const client = await (database ?? db()).connect();

    try {
        await client.query("BEGIN");
        // Serialize submissions for this account and prevent address edits during snapshotting.
        const actor = await client.query(
            "SELECT id FROM app_users WHERE id=$1 AND disabled_at IS NULL AND email_verified=true FOR UPDATE",
            [session.user.id],
        );
        if (!actor.rows.length) throw new AccessDenied();

        const existing = await client.query<{
            order_id: string;
            subtotal_cents: string | number;
            request_hash: string;
        }>(
            `SELECT d.order_id, o.subtotal_cents, d.request_hash
             FROM sandbox_order_details d JOIN orders o ON o.id=d.order_id
             WHERE d.user_id=$1 AND d.request_id=$2`,
            [session.user.id, requestId],
        );

        if (existing.rows[0]) {
            const order = existing.rows[0];
            if (order.request_hash !== requestHash)
                throw new SandboxOrderConflict(
                    "This request ID was already used with different order details.",
                );
            const jobs = await client.query<{ supplier: Product["supplier"] }>(
                "SELECT supplier FROM sandbox_fulfillment_jobs WHERE order_id=$1 ORDER BY supplier",
                [order.order_id],
            );
            await client.query("COMMIT");
            return {
                orderId: order.order_id,
                subtotalCents: Number(order.subtotal_cents),
                suppliers: jobs.rows.map((job) => job.supplier),
                replayed: true,
            };
        }

        if (checkout?.expired)
            throw new SandboxOrderConflict(
                "This checkout review expired. Review your cart again.",
            );
        let approvedOrganization: string | null = null;
        if (checkout) {
            if (!checkout.billingAddress)
                throw new SandboxOrderConflict(
                    "Review your billing address before confirming this order.",
                );
            if (checkout.organizationId) {
                // Purchasing changes and member administration take the exclusive organization lock.
                await client.query(
                    "SELECT id FROM organizations WHERE id=$1 FOR SHARE",
                    [checkout.organizationId],
                );
                const membership = await client.query(
                    `SELECT 1 FROM organization_memberships
                     WHERE user_id=$1 AND organization_id=$2 AND role='buyer' FOR SHARE`,
                    [session.user.id, checkout.organizationId],
                );
                if (!membership.rowCount)
                    throw new SandboxOrderConflict(
                        "Your buying organization changed. Review your cart again.",
                    );
                const policy = await destinationPolicy(
                    client,
                    checkout.organizationId,
                );
                const currentPolicyRevision = policy.required
                    ? policy.revision
                    : undefined;
                if (
                    checkout.destinationPolicyRevision !== currentPolicyRevision
                )
                    throw new SandboxOrderConflict(
                        "Your organization’s destination policy changed. Review your checkout again.",
                    );
                if (policy.required)
                    approvedOrganization = checkout.organizationId;
                const approval = await organizationOrderApproval(
                    client,
                    checkout.organizationId,
                    session.user.id,
                    "demo",
                    checkout.priceHash,
                    checkout.requisitionId,
                );
                if (
                    approval.required &&
                    (!checkout.requisitionId ||
                        approval.id !== checkout.requisitionId)
                )
                    throw new SandboxOrderConflict(
                        "This buying organization requires an unused approved requisition for the current cart. Review your purchasing workspace.",
                    );
            }
            const saved = await client.query<{ revision: number }>(
                "SELECT revision FROM account_carts WHERE user_id=$1 AND catalog_mode='demo' FOR UPDATE",
                [session.user.id],
            );
            if (saved.rows[0]?.revision !== checkout.cartRevision)
                throw new SandboxOrderConflict(
                    "Your saved cart changed. Review it and try again.",
                );
        }

        const shippingSnapshot = approvedOrganization
            ? await approvedOrganizationAddress(
                  client,
                  approvedOrganization,
                  "shipping",
                  { id: addressId, revision: addressRevision },
              )
            : (
                  await client.query(
                      `SELECT recipient,company,line1,line2,city,region,postal_code AS "postalCode",
                    country,phone,instructions FROM account_addresses
             WHERE id=$1 AND user_id=$2 AND revision=$3`,
                      [addressId, session.user.id, addressRevision],
                  )
              ).rows[0];
        if (!shippingSnapshot)
            throw new SandboxOrderConflict(
                "The shipping address is unavailable or changed. Review it and try again.",
            );

        let billingSnapshot = null;
        if (checkout?.billingAddress) {
            billingSnapshot = approvedOrganization
                ? await approvedOrganizationAddress(
                      client,
                      approvedOrganization,
                      "billing",
                      checkout.billingAddress,
                  )
                : (
                      await client.query(
                          `SELECT recipient,company,line1,line2,city,region,postal_code AS "postalCode",country
                 FROM account_addresses WHERE id=$1 AND user_id=$2 AND revision=$3`,
                          [
                              checkout.billingAddress.id,
                              session.user.id,
                              checkout.billingAddress.revision,
                          ],
                      )
                  ).rows[0];
            if (!billingSnapshot)
                throw new SandboxOrderConflict(
                    "The billing address is unavailable or changed. Review it and try again.",
                );
        }

        const products = demoProductsById(sortedItems.map((item) => item.id));
        if (products.length !== sortedItems.length)
            throw new SandboxOrderConflict(
                "One or more items are unavailable in the sandbox catalog.",
            );
        const { lines, subtotalCents } = priceCart(sortedItems, products);
        if (
            subtotalCents !== expectedSubtotalCents ||
            (checkout && checkoutPriceHash(lines) !== checkout.priceHash)
        )
            throw new SandboxOrderConflict(
                "The subtotal changed. Review the current prices and try again.",
            );

        const order = await client.query<{ id: string }>(
            `INSERT INTO orders(idempotency_key,status,subtotal_cents,is_sandbox,organization_id)
             VALUES ($1,'fulfillment_pending',$2,true,$3) RETURNING id`,
            [
                `sandbox:${session.user.id}:${requestId}`,
                subtotalCents,
                checkout?.organizationId ?? null,
            ],
        );
        const orderId = order.rows[0].id;
        if (checkout?.requisitionId)
            await client.query(
                "INSERT INTO organization_requisition_orders(requisition_id,order_id) VALUES($1,$2)",
                [checkout.requisitionId, orderId],
            );
        await client.query(
            `INSERT INTO sandbox_order_details(order_id,user_id,request_id,request_hash,shipping_snapshot,billing_snapshot)
             VALUES ($1,$2,$3,$4,$5,$6)`,
            [
                orderId,
                session.user.id,
                requestId,
                requestHash,
                shippingSnapshot,
                billingSnapshot,
            ],
        );
        for (const { product, quantity, unitCents } of lines) {
            await client.query(
                `INSERT INTO order_items(order_id,supplier,sku_snapshot,description_snapshot,uom_snapshot,quantity,unit_price_cents)
                 VALUES ($1,$2,$3,$4,$5,$6,$7)`,
                [
                    orderId,
                    product.supplier,
                    product.sku,
                    product.name,
                    product.unit,
                    quantity,
                    unitCents,
                ],
            );
        }
        const suppliers = [
            ...new Set(lines.map(({ product }) => product.supplier)),
        ].sort();
        await client.query(
            `INSERT INTO sandbox_fulfillment_jobs(order_id,supplier)
             SELECT $1, supplier FROM unnest($2::text[]) AS supplier`,
            [orderId, suppliers],
        );
        if (checkout) {
            await client.query(
                `INSERT INTO staples_test_dispatch_jobs(order_id)
                 SELECT order_id FROM sandbox_fulfillment_jobs
                 WHERE order_id=$1 AND supplier='Staples'`,
                [orderId],
            );
            await client.query(
                "DELETE FROM account_cart_items WHERE user_id=$1 AND catalog_mode='demo'",
                [session.user.id],
            );
            await client.query(
                "UPDATE account_carts SET revision=revision+1,updated_at=now() WHERE user_id=$1 AND catalog_mode='demo'",
                [session.user.id],
            );
        }
        await client.query("COMMIT");
        return { orderId, subtotalCents, suppliers, replayed: false };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}
