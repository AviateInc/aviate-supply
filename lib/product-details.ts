import { z } from "zod";

const label = z.string().trim().min(1).max(300);
const https = z.url({ protocol: /^https$/ });
const one = <T>(schema: z.ZodType<T>) => schema.optional().catch(undefined);

// Only these customer-facing fields may leave the catalog database.
export const shoppingDetails = z
    .object({
        imageUrl: one(https),
        specifications: one(z.record(label, label)),
        documents: one(z.array(z.object({ name: label, url: https })).max(30)),
        certifications: one(z.array(label).max(30)),
        shippingRestrictions: one(label),
        leadTime: one(label),
        availabilityUpdatedAt: one(z.iso.datetime({ offset: true })),
    })
    .catch({});

export const substitutionIds = z
    .array(
        z
            .string()
            .min(1)
            .max(100)
            .refine((id) => !id.includes("\0")),
    )
    .max(20)
    .catch([]);
