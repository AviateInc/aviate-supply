import {
    allCategories,
    allSuppliers,
    catalogPageSize,
    type CatalogFilters,
} from "./catalog-query";
import { demoProducts, type Product } from "./products";

const productsPerTemplate = 250_000;
const originals = new Map(demoProducts.map((product) => [product.id, product]));

function sample(template: Product, variant: number): Product {
    if (variant === 0) return template;
    const serial = String(variant).padStart(6, "0");
    return {
        ...template,
        id: `sample-${template.id}-${serial}`,
        sku: `${template.sku}-V${serial}`,
        name: `${template.name} · Demo ${serial}`,
    };
}

export function demoProductsById(ids: string[]): Product[] {
    return [...new Set(ids)].flatMap((id) => {
        const original = originals.get(id);
        if (original) return [original];
        const match = /^sample-(.+)-(\d{6})$/.exec(id);
        if (!match) return [];
        const template = originals.get(match[1]);
        const variant = Number(match[2]);
        return template && variant > 0 && variant < productsPerTemplate
            ? [sample(template, variant)]
            : [];
    });
}

export function demoProductBySku(supplier: string, sku: string) {
    const variant = /^(.*)-V(\d{6})$/.exec(sku);
    const template = demoProducts.find(
        (product) =>
            product.supplier === supplier &&
            product.sku === (variant?.[1] ?? sku),
    );
    if (!template) return undefined;
    if (!variant) return template;
    const serial = Number(variant[2]);
    if (serial > 0 && serial < productsPerTemplate)
        return sample(template, serial);
}

export function demoCatalogPage(
    filters: CatalogFilters,
    requestedPage: number,
) {
    const serialSearch = /(?:^|\s)demo\s+(\d{1,6})$/i.exec(filters.q);
    const searchText = serialSearch
        ? filters.q.slice(0, serialSearch.index).replace(/\s*·\s*$/, "")
        : filters.q;
    const terms = searchText.toLowerCase().split(/\s+/).filter(Boolean);
    const templates = demoProducts.filter(
        (product) =>
            (filters.category === allCategories ||
                product.category === filters.category) &&
            (filters.supplier === allSuppliers ||
                product.supplier === filters.supplier) &&
            (!filters.subcategory ||
                filters.subcategory === product.subcategory) &&
            (!filters.brand || filters.brand === product.brand) &&
            (!filters.availability ||
                filters.availability === product.availability),
    );
    const variantSearch = /^(demo-(?:gr|st)-\d{3})-v(\d{0,6})$/i.exec(
        filters.q,
    );
    let first = 0;
    let end = productsPerTemplate;
    let matching: Product[];

    if (variantSearch) {
        const [, sku, prefix] = variantSearch;
        matching = templates.filter(
            (product) => product.sku.toLowerCase() === sku.toLowerCase(),
        );
        first = Math.max(1, Number(prefix.padEnd(6, "0")));
        end = Math.min(productsPerTemplate, Number(prefix.padEnd(6, "9")) + 1);
    } else {
        if (serialSearch) {
            const serial = Number(serialSearch[1]);
            first = Math.max(1, serial);
            end = Math.min(productsPerTemplate, serial + 1);
        }
        matching = templates.filter((product) => {
            const text =
                `${product.name} ${product.sku} ${product.brand} ${product.category} ${product.subcategory ?? ""} ${product.supplier}`.toLowerCase();
            return terms.every((term) => text.includes(term));
        });
    }

    if (filters.sort === "name")
        matching.sort((a, b) => a.name.localeCompare(b.name, "en"));
    if (filters.sort === "low") matching.sort((a, b) => a.price - b.price);
    if (filters.sort === "high") matching.sort((a, b) => b.price - a.price);

    const variants = Math.max(0, end - first);
    const total = matching.length * variants;
    const pageCount = Math.max(1, Math.ceil(total / catalogPageSize));
    const page = Math.min(requestedPage, pageCount);
    const offset = (page - 1) * catalogPageSize;
    // Featured pages alternate the existing designs. Ordered pages group a design's variants together.
    const products = Array.from(
        { length: Math.min(catalogPageSize, total - offset) },
        (_, index) => {
            const position = offset + index;
            return filters.sort === "featured"
                ? sample(
                      matching[position % matching.length],
                      first + Math.floor(position / matching.length),
                  )
                : sample(
                      matching[Math.floor(position / variants)],
                      first + (position % variants),
                  );
        },
    );
    return { products, total, page, pageCount };
}
