import { z } from "zod";
import { canPurchase, quantityAllowed, type Product } from "./products";

export const cartSchema = z
    .array(
        z.object({
            id: z.string().min(1).max(100),
            quantity: z.number().int().min(1).max(999),
        }),
    )
    .min(1)
    .max(100)
    .refine(
        (lines) => new Set(lines.map((l) => l.id)).size === lines.length,
        "Duplicate products",
    );
export function priceCart(input: unknown, products: Product[]) {
    const lines = cartSchema.parse(input).map((line) => {
        const p = products.find((p) => p.id === line.id);
        if (!p || !canPurchase(p) || !quantityAllowed(p, line.quantity))
            throw new Error(
                "An item is unavailable or its quantity no longer meets the purchase requirements",
            );
        return { ...line, product: p, unitCents: Math.round(p.price * 100) };
    });

    const subtotalCents = lines.reduce(
        (sum, line) => sum + line.unitCents * line.quantity,
        0,
    );
    return { lines, subtotalCents };
}

export function cartIssues(
    items: { id: string; quantity: number }[],
    products: Product[],
) {
    const byId = new Map(products.map((product) => [product.id, product]));
    return items.filter(({ id, quantity }) => {
        const product = byId.get(id);
        return (
            !product ||
            !canPurchase(product) ||
            !quantityAllowed(product, quantity)
        );
    });
}
