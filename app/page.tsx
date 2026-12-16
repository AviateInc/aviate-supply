import { getCatalogPage } from "@/lib/catalog";
import { readCatalogQuery } from "@/lib/catalog-query";
import { currentAccount } from "@/lib/auth/session";
import { resolveOrganizationPricing } from "@/lib/organization-pricing";
import { sandboxOrdersEnabled } from "@/lib/sandbox-orders";
import { staffNavigation } from "@/lib/staff-navigation";
import Storefront from "./storefront";

export const dynamic = "force-dynamic";
export default async function Page({
    searchParams,
}: {
    searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
    const params = await searchParams;
    const { filters, position } = readCatalogQuery(params);
    const sandboxCheckout = sandboxOrdersEnabled();
    const accountPricing =
        process.env.CATALOG_MODE === "live" || sandboxCheckout;
    const account = accountPricing
        ? await currentAccount()
        : await currentAccount().catch(() => null);
    const { organizations, scope } = resolveOrganizationPricing(
        accountPricing ? account : null,
        filters.organization,
    );
    const organization =
        scope?.organizationId ??
        (organizations.length || filters.organization ? "public" : undefined);
    const catalog = await getCatalogPage(filters, position, scope);
    return (
        <Storefront
            key={`${account?.user.id ?? "guest"}:${organization ?? "public"}`}
            catalog={catalog}
            filters={{ ...filters, organization }}
            organizations={organizations}
            sandboxCheckout={sandboxCheckout}
            staffLinks={staffNavigation(account)}
            openCart={params.cart === "open"}
        />
    );
}
