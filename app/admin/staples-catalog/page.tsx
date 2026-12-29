import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AccessDenied, can } from "@/lib/auth/permissions";
import { currentAccount } from "@/lib/auth/session";
import {
    readStaplesCatalogPreview,
    staplesCatalogPreviewPath,
} from "@/lib/staples-catalog-preview";
import WorkspaceFrame from "../workspace-frame";
import { NumberedCatalogPagination } from "../../catalog-pagination";
import PreviewImage from "./preview-image";

export const metadata = {
    title: "Staples catalog preview | Aviate Supply",
    robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";

export default async function StaplesCatalogPreview({
    searchParams,
}: {
    searchParams: Promise<{ q?: string | string[]; page?: string | string[] }>;
}) {
    const session = await currentAccount();
    if (!session)
        redirect(
            "/sign-in?returnTo=" +
                encodeURIComponent(staplesCatalogPreviewPath),
        );
    if (!can(session, "catalog:read")) notFound();
    const params = await searchParams;
    const { batch, products, search, page, pageCount } =
        await readStaplesCatalogPreview(session, {
            search: params.q,
            page: params.page,
        }).catch((error: unknown) => {
            if (error instanceof AccessDenied) notFound();
            throw error;
        });
    const query = search ? { q: search } : undefined;
    return (
        <WorkspaceFrame
            session={session}
            currentPath={staplesCatalogPreviewPath}
        >
            <section className="account-intro">
                <h1>Staples catalog preview</h1>
                {batch && (
                    <p>
                        Staff preview of the Staples exhibit dated{" "}
                        <time dateTime={batch.effectiveOn}>
                            {batch.effectiveOn}
                        </time>
                        .
                    </p>
                )}
                <form
                    action={staplesCatalogPreviewPath}
                    method="get"
                    className="organization-form"
                    role="search"
                >
                    <label>
                        Staples SKU or product name
                        <input
                            type="search"
                            name="q"
                            key={search}
                            defaultValue={search}
                            maxLength={100}
                        />
                    </label>
                    <button className="button navy">Find products</button>
                    {search && (
                        <Link href={staplesCatalogPreviewPath}>
                            Clear search
                        </Link>
                    )}
                </form>
            </section>
            {products.length ? (
                <section
                    className="staples-preview-grid"
                    aria-label="Staples products"
                >
                    {products.map((product) => (
                        <article
                            className="account-card staples-preview-card"
                            key={`${batch?.id}:${product.sourceRow}`}
                        >
                            <PreviewImage
                                url={product.image}
                                name={product.name}
                            />
                            <h2>{product.name}</h2>
                            {product.brand && <p>{product.brand}</p>}
                            <p>
                                SKU {product.sku} · {product.orderUnit} ·{" "}
                                {product.packQuantity} per pack
                            </p>
                            <p>
                                Partner cost{" "}
                                {product.partnerCost === null
                                    ? "unavailable"
                                    : `$${product.partnerCost}`}
                            </p>
                            {product.duplicate && (
                                <p>Multiple exhibit rows for this SKU</p>
                            )}
                        </article>
                    ))}
                </section>
            ) : (
                <section className="account-card">
                    <h2>
                        {batch
                            ? "No products match this page"
                            : "No Staples exhibit staged yet"}
                    </h2>
                </section>
            )}
            <NumberedCatalogPagination
                page={page}
                pageCount={pageCount}
                action={staplesCatalogPreviewPath}
                query={query}
                hrefForPage={(target) =>
                    `${staplesCatalogPreviewPath}?${new URLSearchParams({ ...query, page: String(target) })}`
                }
            />
        </WorkspaceFrame>
    );
}
