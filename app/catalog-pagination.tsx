import Link from "next/link";
import type { CatalogPage } from "@/lib/catalog";
import { catalogHref, type CatalogFilters } from "@/lib/catalog-query";

export default function CatalogPagination({
    catalog,
    filters,
    pending,
    goToPage,
}: {
    catalog: CatalogPage;
    filters: CatalogFilters;
    pending: boolean;
    goToPage: (page: number) => void;
}) {
    if (catalog.mode === "live") {
        if (!catalog.previous && !catalog.next) return null;
        return (
            <nav className="catalog-pagination" aria-label="Catalog pagination">
                {catalog.previous && (
                    <Link
                        className="button navy"
                        href={catalogHref(filters, catalog.previous)}
                        prefetch={false}
                    >
                        Previous
                    </Link>
                )}
                {catalog.next && (
                    <Link
                        className="button navy"
                        href={catalogHref(filters, catalog.next)}
                        prefetch={false}
                    >
                        Next
                    </Link>
                )}
            </nav>
        );
    }

    const { page, pageCount } = catalog;
    if (pageCount < 2) return null;
    return (
        <nav className="catalog-pagination" aria-label="Catalog pagination">
            {page > 1 && (
                <Link
                    className="button navy"
                    href={catalogHref(filters, { page: page - 1 })}
                    prefetch={false}
                >
                    Previous
                </Link>
            )}
            <form
                onSubmit={(event) => {
                    event.preventDefault();
                    const target = Number(
                        new FormData(event.currentTarget).get("page"),
                    );
                    if (
                        Number.isSafeInteger(target) &&
                        target >= 1 &&
                        target <= pageCount
                    )
                        goToPage(target);
                }}
            >
                <label>
                    Page{" "}
                    <input
                        key={`${page}:${pageCount}`}
                        aria-label="Catalog page number"
                        name="page"
                        type="number"
                        min={1}
                        max={pageCount}
                        defaultValue={page}
                        required
                    />
                    <span>of {pageCount.toLocaleString("en-US")}</span>
                </label>
                <button
                    className="button navy"
                    type="submit"
                    disabled={pending}
                >
                    Go
                </button>
            </form>
            {page < pageCount && (
                <Link
                    className="button navy"
                    href={catalogHref(filters, { page: page + 1 })}
                    prefetch={false}
                >
                    Next
                </Link>
            )}
        </nav>
    );
}
