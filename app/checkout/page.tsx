import { notFound, redirect } from "next/navigation";
import { listAddresses } from "@/lib/addresses";
import { currentAccount } from "@/lib/auth/session";
import { cartProducts } from "@/lib/catalog";
import { cartIssues, priceCart } from "@/lib/cart";
import { resolveOrganizationPricing } from "@/lib/organization-pricing";
import { punchoutSession } from "@/lib/punchout";
import { readSavedCart } from "@/lib/saved-cart";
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
    const [cart, { addresses }] = await Promise.all([
        readSavedCart(session, sandbox ? "demo" : "live"),
        listAddresses(session),
    ]);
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
                addresses={addresses}
                cartRevision={cart.revision}
                cartSize={cart.items.length}
                subtotalCents={subtotalCents}
                sandbox={sandbox}
            />
        </AccountFrame>
    );
}
