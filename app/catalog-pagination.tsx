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

    return (
        <NumberedCatalogPagination
            page={catalog.page}
            pageCount={catalog.pageCount}
            hrefForPage={(page) => catalogHref(filters, { page })}
            pending={pending}
            goToPage={goToPage}
        />
    );
}

export function NumberedCatalogPagination({
    page,
    pageCount,
    hrefForPage,
    action,
    query,
    pending = false,
    goToPage,
}: {
    page: number;
    pageCount: number;
    hrefForPage: (page: number) => string;
    action?: string;
    query?: Record<string, string>;
    pending?: boolean;
    goToPage?: (page: number) => void;
}) {
    if (pageCount < 2) return null;
    return (
        <nav className="catalog-pagination" aria-label="Catalog pagination">
            {page > 1 && (
                <Link
                    className="button navy"
                    href={hrefForPage(page - 1)}
                    prefetch={false}
                >
                    Previous
                </Link>
            )}
            <form
                action={action}
                method="get"
                onSubmit={
                    goToPage
                        ? (event) => {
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
                          }
                        : undefined
                }
            >
                {Object.entries(query ?? {}).map(([name, value]) => (
                    <input key={name} type="hidden" name={name} value={value} />
                ))}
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
                    href={hrefForPage(page + 1)}
                    prefetch={false}
                >
                    Next
                </Link>
            )}
        </nav>
    );
}
