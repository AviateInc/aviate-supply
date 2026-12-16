import Link from "next/link";
import { pricingHref } from "@/lib/catalog-query";
import {
    availabilityLabels,
    money,
    quantityRule,
    type Product,
} from "@/lib/products";

export default function ProductComparison({
    products,
    organization,
    remove,
}: {
    products: Product[];
    organization?: string;
    remove: (id: string) => void;
}) {
    const specs = [
        ...new Set(
            products.flatMap(({ details }) =>
                Object.keys(details?.specifications ?? {}),
            ),
        ),
    ];
    const facts = [
        [
            "Price",
            (p: Product) => `${money(Math.round(p.price * 100))} / ${p.unit}`,
        ],
        ["Supplier", (p: Product) => p.supplier],
        ["Brand", (p: Product) => p.brand],
        ["SKU", (p: Product) => p.sku],
        ["Part number", (p: Product) => p.partNumber],
        ["Pack size", (p: Product) => p.packSize],
        ["Order quantity", quantityRule],
        [
            "Availability",
            (p: Product) =>
                p.availability && availabilityLabels[p.availability],
        ],
        ...specs.map(
            (key) =>
                [
                    key,
                    (p: Product) => p.details?.specifications?.[key],
                ] as const,
        ),
    ] as const;
    return (
        <section
            className="shopping-comparison"
            aria-labelledby="comparison-title"
        >
            <h3 id="comparison-title">Compare products</h3>
            <p role="status">
                {products.length} of 4 products selected. Add at least two to
                compare.
            </p>
            <div
                className="shopping-table"
                tabIndex={0}
                role="region"
                aria-label="Product comparison table"
            >
                <table>
                    <caption>Selected products and specifications</caption>
                    <thead>
                        <tr>
                            <th scope="col">Product</th>
                            {products.map((product) => (
                                <th key={product.id} scope="col">
                                    <Link
                                        href={pricingHref(
                                            `/catalog/${encodeURIComponent(product.id)}`,
                                            organization,
                                        )}
                                    >
                                        {product.name}
                                    </Link>
                                    <button
                                        className="text-button"
                                        onClick={() => remove(product.id)}
                                        aria-label={`Remove ${product.name} from comparison`}
                                    >
                                        Remove
                                    </button>
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {facts.map(([label, render], i) => (
                            <tr key={i}>
                                <th scope="row">{label}</th>
                                {products.map((p) => (
                                    <td key={p.id}>
                                        {render(p) || "Unavailable"}
                                    </td>
                                ))}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </section>
    );
}
