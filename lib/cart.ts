import { z } from "zod";
import type { Product } from "./products";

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
        if (!p) throw new Error("An item is no longer available");
        return { ...line, product: p, unitCents: Math.round(p.price * 100) };
    });

    const subtotalCents = lines.reduce(
        (sum, line) => sum + line.unitCents * line.quantity,
        0,
    );
    return { lines, subtotalCents };
}
