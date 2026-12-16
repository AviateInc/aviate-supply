import { randomUUID } from "node:crypto";
import { z } from "zod";
import { AccessDenied } from "@/lib/auth/permissions";
import { currentAccount } from "@/lib/auth/session";
import { authSettings } from "@/lib/auth/settings";
import { cartProducts } from "@/lib/catalog";
import { cartIssues, priceCart } from "@/lib/cart";
import { db } from "@/lib/db";
import { organizationOrderApproval } from "@/lib/organization-order-approval";
import { checkoutDestinations } from "@/lib/organization-destinations";
import { readBody, sameOrigin } from "@/lib/http";
import { resolveOrganizationPricing } from "@/lib/organization-pricing";
import { punchoutSession } from "@/lib/punchout";
import { readSavedCart } from "@/lib/saved-cart";
import {
    checkoutPriceHash,
    sandboxOrdersEnabled,
    sealSandboxReview,
} from "@/lib/sandbox-orders";

const inputSchema = z
    .object({
        addressId: z.uuid(),
        addressRevision: z.number().int().positive(),
        billingAddress: z
            .object({ id: z.uuid(), revision: z.number().int().positive() })
            .strict()
            .optional(),
        cartRevision: z.number().int().nonnegative(),
        expectedSubtotalCents: z.number().int().nonnegative().nullable(),
    })
    .strict();
const headers = { "Cache-Control": "no-store" };
const failure = (error: string, status: number) =>
    Response.json({ error }, { status, headers });

export async function POST(request: Request) {
    if (!sameOrigin(request)) return failure("Unapproved request origin.", 403);
    const sandbox = sandboxOrdersEnabled();
    if (!sandbox && process.env.CATALOG_MODE !== "live")
        return failure("Account checkout review is unavailable.", 404);

    try {
        if (await punchoutSession())
            return failure("Return this cart to your purchasing system.", 409);
        const session = await currentAccount();
        if (!session) return failure("Sign in to review your checkout.", 401);

        let input: z.infer<typeof inputSchema>;
        try {
            input = inputSchema.parse(
                JSON.parse(await readBody(request, 2048)),
            );
        } catch {
            return failure(
                "Select a saved shipping address and review your cart.",
                400,
            );
        }
        const requested = new URL(request.url).searchParams.get("organization");
        const { scope, organizations } = resolveOrganizationPricing(
            session,
            requested,
        );
        if (requested && requested !== "public" && !scope)
            return failure(
                "This buying organization is unavailable for your account.",
                409,
            );

        const [cart, destinations] = await Promise.all([
            readSavedCart(session, sandbox ? "demo" : "live"),
            checkoutDestinations(session, scope?.organizationId),
        ]);
        if (cart.revision !== input.cartRevision || !cart.items.length)
            return failure(
                "Your saved cart changed. Review it and try again.",
                409,
            );
        const address = destinations.shipping.find(
            ({ id, revision }) =>
                id === input.addressId && revision === input.addressRevision,
        );
        if (!address)
            return failure(
                "The shipping address is unavailable or changed. Select a current address.",
                409,
            );
        const billingSelection = input.billingAddress ?? address;
        const billingAddress = destinations.billing.find(
            ({ id, revision }) =>
                id === billingSelection.id &&
                revision === billingSelection.revision,
        );
        if (!billingAddress)
            return failure(
                "The billing address is unavailable or changed. Select a current address.",
                409,
            );
        const products = await cartProducts(
            cart.items.map(({ id }) => id),
            scope,
        );
        if (cartIssues(cart.items, products).length)
            return failure(
                "One or more items are unavailable. Review your saved cart.",
                409,
            );
        const { lines, subtotalCents } = priceCart(cart.items, products);
        const priceHash = checkoutPriceHash(lines);
        const approval =
            scope &&
            (await organizationOrderApproval(
                db(),
                scope.organizationId,
                session.user.id,
                sandbox ? "demo" : "live",
                priceHash,
            ));
        if (approval && approval.required && !approval.id)
            return failure(
                "This buying organization requires an unused approved requisition for the current cart. Review your purchasing workspace.",
                409,
            );

        const reviewToken = sandbox
            ? await sealSandboxReview(
                  {
                      requestId: randomUUID(),
                      ownerId: session.user.id,
                      organizationId: scope?.organizationId ?? null,
                      addressId: address.id,
                      addressRevision: address.revision,
                      billingAddress: {
                          id: billingAddress.id,
                          revision: billingAddress.revision,
                      },
                      destinationPolicyRevision: destinations.policyRevision,
                      cartRevision: cart.revision,
                      items: cart.items,
                      expectedSubtotalCents: subtotalCents,
                      priceHash,
                      requisitionId: approval
                          ? (approval.id ?? undefined)
                          : undefined,
                  },
                  authSettings()!.secret,
              )
            : null;

        return Response.json(
            {
                address,
                billingAddress,
                organization:
                    organizations.find(({ id }) => id === scope?.organizationId)
                        ?.name ?? null,
                lines: lines.map(({ id, quantity, unitCents, product }) => ({
                    id,
                    quantity,
                    unitCents,
                    name: product.name,
                    sku: product.sku,
                })),
                subtotalCents,
                currency: "USD",
                pricesChanged:
                    input.expectedSubtotalCents !== null &&
                    input.expectedSubtotalCents !== subtotalCents,
                reviewToken,
            },
            { headers },
        );
    } catch (error) {
        if (error instanceof AccessDenied)
            return failure("Sign in again to review checkout.", 403);
        return failure("Checkout review is temporarily unavailable.", 503);
    }
}
