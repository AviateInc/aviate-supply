import { readCatalogQuery } from "@/lib/catalog-query";
import { currentAccount } from "@/lib/auth/session";
import { resolveOrganizationPricing } from "@/lib/organization-pricing";
import AccountFrame from "../account-frame";
import QuickOrderForm from "./quick-order-form";

export const metadata = { title: "Quick order | Aviate Supply" };

export default async function QuickOrder({
    searchParams,
}: {
    searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
    const { filters } = readCatalogQuery(await searchParams);
    const session =
        process.env.CATALOG_MODE === "live" ? await currentAccount() : null;
    const { scope } = resolveOrganizationPricing(session, filters.organization);
    return (
        <AccountFrame>
            <article className="shopping-copy">
                <h1>Quick order</h1>
                <p>
                    Enter a SKU or part number and a quantity, or upload up to
                    100 rows for review.
                </p>
                <QuickOrderForm
                    organization={
                        filters.organization ??
                        scope?.organizationId ??
                        "public"
                    }
                />
            </article>
        </AccountFrame>
    );
}
