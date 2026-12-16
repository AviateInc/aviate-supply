export const catalogPageSize = 24;
export const catalogSearchLimit = 100;
export const allCategories = "All essentials";
export const allSuppliers = "All suppliers";

const sortOptions = ["featured", "low", "high", "name"] as const;
export type CatalogSort = (typeof sortOptions)[number];
export type CatalogFilters = {
    q: string;
    category: string;
    supplier: string;
    sort: CatalogSort;
    organization?: string;
    subcategory?: string;
    brand?: string;
    availability?: "in-stock" | "out-of-stock" | "backorder";
};
export type CatalogPosition = {
    page?: number;
    after?: string;
    before?: string;
};

export function readCatalogQuery(
    params: Record<string, string | string[] | undefined>,
): { filters: CatalogFilters; position: CatalogPosition } {
    const value = (key: string) =>
        typeof params[key] === "string" ? params[key] : "";
    const sort = value("sort");
    const page = Number(value("page"));
    const supplier = value("supplier");
    const normalized = (key: string) =>
        value(key).replaceAll("\0", "").trim().slice(0, 100) || undefined;
    const availability = value("availability");
    const cursor = (key: string) =>
        value(key).replaceAll("\0", "").slice(0, 100) || undefined;
    const after = cursor("after");
    return {
        filters: {
            q: value("q")
                .replaceAll("\0", "")
                .trim()
                .slice(0, catalogSearchLimit),
            category:
                value("category").replaceAll("\0", "").slice(0, 100) ||
                allCategories,
            supplier:
                supplier === "Grainger" || supplier === "Staples"
                    ? supplier
                    : allSuppliers,
            sort: sortOptions.find((option) => option === sort) ?? "featured",
            organization: value("organization").slice(0, 37) || undefined,
            subcategory: normalized("subcategory"),
            brand: normalized("brand"),
            availability:
                availability === "in-stock" ||
                availability === "out-of-stock" ||
                availability === "backorder"
                    ? availability
                    : undefined,
        },
        position: {
            page: Number.isSafeInteger(page) && page > 0 ? page : 1,
            after,
            before: after ? undefined : cursor("before"),
        },
    };
}

export function catalogHref(
    filters: CatalogFilters,
    position: CatalogPosition = {},
) {
    const params = new URLSearchParams();
    if (filters.q.trim()) params.set("q", filters.q.trim());
    if (filters.category !== allCategories)
        params.set("category", filters.category);
    if (filters.supplier !== allSuppliers)
        params.set("supplier", filters.supplier);
    if (filters.sort !== "featured") params.set("sort", filters.sort);
    if (filters.organization) params.set("organization", filters.organization);
    if (filters.subcategory) params.set("subcategory", filters.subcategory);
    if (filters.brand) params.set("brand", filters.brand);
    if (filters.availability) params.set("availability", filters.availability);
    if (position.page && position.page > 1)
        params.set("page", String(position.page));
    if (position.after) params.set("after", position.after);
    if (position.before) params.set("before", position.before);
    return params.size ? `/?${params}#catalog` : "/#catalog";
}

export function pricingHref(path: string, organization?: string) {
    return organization
        ? `${path}?${new URLSearchParams({ organization })}`
        : path;
}
