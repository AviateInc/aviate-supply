import { z } from "zod";

export const dimensionKinds = [
    "department",
    "location",
    "cost-center",
] as const;
export const dimensionLabels = {
    department: "Department",
    location: "Location",
    "cost-center": "Cost center",
};

export const organizationPurchaseCommand = z.discriminatedUnion("action", [
    z
        .object({
            action: z.literal("dimension"),
            id: z.uuid(),
            kind: z.enum(dimensionKinds),
            code: z
                .string()
                .trim()
                .toUpperCase()
                .regex(/^[A-Z0-9][A-Z0-9_.-]{0,39}$/),
            name: z.string().trim().min(1).max(120),
            active: z.boolean(),
        })
        .strict(),
    z
        .object({
            action: z.literal("policy"),
            revision: z.number().int().nonnegative(),
            limitCents: z.number().int().positive().max(100_000_000_000),
            approverId: z.uuid(),
        })
        .strict(),
    z
        .object({
            action: z.literal("submit"),
            id: z.uuid(),
            previousId: z.uuid().optional(),
            title: z.string().trim().min(1).max(120),
            note: z.string().trim().max(2000),
            revision: z.number().int().nonnegative(),
            priceHash: z.hash("sha256"),
            policyRevision: z.number().int().positive(),
            dimensions: z.array(z.uuid()).max(3),
        })
        .strict(),
    z
        .object({
            action: z.enum(["approve", "reject"]),
            id: z.uuid(),
            requisitionId: z.uuid(),
            note: z.string().trim().max(2000),
        })
        .strict(),
    z
        .object({
            action: z.literal("reroute"),
            id: z.uuid(),
            requisitionId: z.uuid(),
            approverId: z.uuid(),
            note: z.string().trim().min(1).max(2000),
        })
        .strict(),
]);

export type PurchaseCommand = z.infer<typeof organizationPurchaseCommand>;
