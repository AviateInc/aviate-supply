import { z } from "zod";

export type CartLine = { id: string; quantity: number };
export const cartLinesSchema = z
    .array(
        z
            .object({
                id: z.string().min(1).max(100),
                quantity: z.number().int().min(1).max(999),
            })
            .strict(),
    )
    .max(100)
    .refine(
        (lines) => new Set(lines.map((line) => line.id)).size === lines.length,
        "Duplicate products",
    );
export const guestCartSchema = z
    .object({ mergeId: z.uuid(), items: cartLinesSchema })
    .strict();
export type GuestCart = { mergeId: string; items: CartLine[] };
