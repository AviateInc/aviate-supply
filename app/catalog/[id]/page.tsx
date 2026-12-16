import Link from "next/link";
import { notFound } from "next/navigation";
import { currentAccount } from "@/lib/auth/session";
import { cartProducts, productAlternatives } from "@/lib/catalog";
import {
    catalogHref,
    pricingHref,
    readCatalogQuery,
} from "@/lib/catalog-query";
import { resolveOrganizationPricing } from "@/lib/organization-pricing";
import { money } from "@/lib/products";
import AccountFrame from "../../account-frame";
import { ProductFacts, ProductVisual } from "../product-content";
import ProductActions from "../product-actions";

export const dynamic = "force-dynamic";

export default async function ProductPage({
    params,
    searchParams,
}: {
    params: Promise<{ id: string }>;
    searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
    const [{ id }, query] = await Promise.all([params, searchParams]);
    if (id.length > 100 || id.includes("\0")) notFound();
    const { filters } = readCatalogQuery(query);
    const demo = process.env.CATALOG_MODE !== "live";
    const { scope } = resolveOrganizationPricing(
        demo ? null : await currentAccount(),
        filters.organization,
    );
    const organization = filters.organization ?? scope?.organizationId;
    const [product] = await cartProducts([id], scope);
    if (!product) notFound();
    const { variants, substitutes } = await productAlternatives(product, scope);
    return (
        <AccountFrame>
            <nav aria-label="Catalog path" className="shopping-links">
                <Link href={pricingHref("/catalog", organization)}>
                    Browse catalog
                </Link>
                <Link
                    href={catalogHref({
                        ...filters,
                        category: product.category,
                        organization,
                    })}
                >
                    {product.category}
                </Link>
                {product.subcategory && (
                    <Link
                        href={catalogHref({
                            ...filters,
                            category: product.category,
                            subcategory: product.subcategory,
                            organization,
                        })}
                    >
                        {product.subcategory}
                    </Link>
                )}
            </nav>
            <div className="shopping-product">
                <div className="shopping-product-art">
                    <ProductVisual product={product} />
                </div>
                <article className="shopping-copy">
                    <p>
                        {product.supplier}
                        {product.brand ? ` · ${product.brand}` : ""}
                    </p>
                    <h1>{product.name}</h1>
                    <p>{product.description}</p>
                    <p>
                        <strong>
                            {money(Math.round(product.price * 100))} /{" "}
                            {product.unit}
                        </strong>{" "}
                        ·{" "}
                        {demo
                            ? "Sample price"
                            : scope
                              ? "Organization pricing"
                              : "Public pricing"}
                    </p>
                    <ProductActions
                        product={product}
                        organization={organization}
                    />
                    <ProductFacts product={product} demo={demo} />
                    {(
                        [
                            ["Variants", variants],
                            ["Supplier-listed alternatives", substitutes],
                        ] as const
                    ).map(
                        ([heading, items]) =>
                            items.length > 0 && (
                                <section key={heading}>
                                    <h2>{heading}</h2>
                                    <ul className="shopping-list">
                                        {items.map(({ id, name, sku }) => (
                                            <li key={id}>
                                                <Link
                                                    href={pricingHref(
                                                        `/catalog/${encodeURIComponent(id)}`,
                                                        organization,
                                                    )}
                                                >
                                                    {name} · {sku}
                                                </Link>
                                            </li>
                                        ))}
                                    </ul>
                                </section>
                            ),
                    )}
                </article>
            </div>
        </AccountFrame>
    );
}
