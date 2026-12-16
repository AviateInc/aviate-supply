import { notFound, redirect } from "next/navigation";
import { currentAccount } from "@/lib/auth/session";
import { AccessDenied } from "@/lib/auth/permissions";
import { cartProducts } from "@/lib/catalog";
import { cartIssues, priceCart } from "@/lib/cart";
import { resolveOrganizationPricing } from "@/lib/organization-pricing";
import { punchoutSession } from "@/lib/punchout";
import { readSavedCart } from "@/lib/saved-cart";
import { checkoutDestinations } from "@/lib/organization-destinations";
import { sandboxOrdersEnabled } from "@/lib/sandbox-orders";
import AccountFrame from "../account-frame";
import CheckoutReview from "./checkout-review";

export const metadata = { title: "Checkout review | Aviate Supply" };
export const dynamic = "force-dynamic";

export default async function Checkout({
    searchParams,
}: {
    searchParams: Promise<{ organization?: string | string[] }>;
}) {
    const sandbox = sandboxOrdersEnabled();
    if (!sandbox && process.env.CATALOG_MODE !== "live") notFound();
    if (await punchoutSession()) redirect("/");
    const session = await currentAccount();
    if (!session) redirect("/sign-in?returnTo=%2Fcheckout");

    const { organization } = await searchParams;
    const requested = typeof organization === "string" ? organization : null;
    const { scope, organizations } = resolveOrganizationPricing(
        session,
        requested,
    );
    if (requested && requested !== "public" && !scope) notFound();
    const [cart, destinations] = await Promise.all([
        readSavedCart(session, sandbox ? "demo" : "live"),
        checkoutDestinations(session, scope?.organizationId),
    ]).catch((error: unknown) => {
        if (error instanceof AccessDenied) notFound();
        throw error;
    });
    const products = await cartProducts(
        cart.items.map(({ id }) => id),
        scope,
    );
    const subtotalCents =
        cart.items.length && !cartIssues(cart.items, products).length
            ? priceCart(cart.items, products).subtotalCents
            : null;

    return (
        <AccountFrame>
            <CheckoutReview
                key={`${session.user.id}:${scope?.organizationId ?? "public"}:${sandbox}`}
                ownerId={session.user.id}
                organization={scope?.organizationId ?? "public"}
                organizationName={
                    organizations.find(({ id }) => id === scope?.organizationId)
                        ?.name ?? null
                }
                shippingAddresses={destinations.shipping}
                billingAddresses={destinations.billing}
                approvedDestinationsRequired={
                    destinations.policyRevision !== undefined
                }
                cartRevision={cart.revision}
                cartSize={cart.items.length}
                subtotalCents={subtotalCents}
                sandbox={sandbox}
            />
        </AccountFrame>
    );
}
