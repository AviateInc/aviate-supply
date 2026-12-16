import Link from "next/link";
import { currentAccount } from "@/lib/auth/session";
import { catalogDirectory } from "@/lib/catalog";
import { catalogHref, readCatalogQuery } from "@/lib/catalog-query";
import { resolveOrganizationPricing } from "@/lib/organization-pricing";
import AccountFrame from "../account-frame";

export const metadata = { title: "Browse the catalog | Aviate Supply" };

export default async function CatalogDirectory({
    searchParams,
}: {
    searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
    const { filters } = readCatalogQuery(await searchParams);
    const demo = process.env.CATALOG_MODE !== "live";
    const { scope } = resolveOrganizationPricing(
        demo ? null : await currentAccount(),
        filters.organization,
    );
    const directory = await catalogDirectory(scope);
    const groups = Map.groupBy(directory.taxonomy, ({ category }) => category);
    const browse = readCatalogQuery({
        organization: filters.organization ?? scope?.organizationId,
    }).filters;
    return (
        <AccountFrame>
            <article className="shopping-copy">
                <h1>Browse the catalog</h1>
                {demo && <p>Sample catalog</p>}
                {groups.size === 0 && (
                    <p>
                        There are no catalog products available in this buying
                        context.
                    </p>
                )}
                <h2>Categories</h2>
                <div className="shopping-directory">
                    {[...groups.entries()].map(([category, children]) => (
                        <section key={category}>
                            <h3>
                                <Link
                                    href={catalogHref({ ...browse, category })}
                                >
                                    {category}
                                </Link>
                            </h3>
                            <ul className="shopping-list">
                                {[
                                    ...new Set(
                                        children.map(
                                            ({ subcategory }) => subcategory,
                                        ),
                                    ),
                                ]
                                    .filter(Boolean)
                                    .map((subcategory) => (
                                        <li key={subcategory}>
                                            <Link
                                                href={catalogHref({
                                                    ...browse,
                                                    category,
                                                    subcategory,
                                                })}
                                            >
                                                {subcategory}
                                            </Link>
                                        </li>
                                    ))}
                            </ul>
                        </section>
                    ))}
                </div>
                <h2>Suppliers</h2>
                <ul className="shopping-links">
                    {directory.suppliers.map((supplier) => (
                        <li key={supplier}>
                            <Link href={catalogHref({ ...browse, supplier })}>
                                {supplier}
                            </Link>
                        </li>
                    ))}
                </ul>
                <h2>Brands</h2>
                <ul className="shopping-links">
                    {directory.brands.map((brand) => (
                        <li key={brand}>
                            <Link href={catalogHref({ ...browse, brand })}>
                                {brand}
                            </Link>
                        </li>
                    ))}
                </ul>
            </article>
        </AccountFrame>
    );
}
