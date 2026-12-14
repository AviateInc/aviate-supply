import { getCatalogPage } from "@/lib/catalog";
import { readCatalogQuery } from "@/lib/catalog-query";
import Storefront from "./storefront";

export const dynamic = "force-dynamic";
export default async function Page({
    searchParams,
}: {
    searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
    const { filters, position } = readCatalogQuery(await searchParams);
    const catalog = await getCatalogPage(filters, position);
    return <Storefront catalog={catalog} filters={filters} />;
}
