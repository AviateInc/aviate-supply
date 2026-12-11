import { z } from "zod";

export const usRegions = [
    "AL",
    "AK",
    "AZ",
    "AR",
    "CA",
    "CO",
    "CT",
    "DE",
    "DC",
    "FL",
    "GA",
    "HI",
    "ID",
    "IL",
    "IN",
    "IA",
    "KS",
    "KY",
    "LA",
    "ME",
    "MD",
    "MA",
    "MI",
    "MN",
    "MS",
    "MO",
    "MT",
    "NE",
    "NV",
    "NH",
    "NJ",
    "NM",
    "NY",
    "NC",
    "ND",
    "OH",
    "OK",
    "OR",
    "PA",
    "RI",
    "SC",
    "SD",
    "TN",
    "TX",
    "UT",
    "VT",
    "VA",
    "WA",
    "WV",
    "WI",
    "WY",
    "AS",
    "GU",
    "MP",
    "PR",
    "VI",
    "AA",
    "AE",
    "AP",
] as const;

const text = (max: number) =>
    z
        .string()
        .trim()
        .max(max)
        .regex(
            /^[^\x00-\x1f\x7f]*$/,
            "Use a single line without control characters.",
        );

export const addressFields = z
    .object({
        label: text(80).min(1),
        recipient: text(120).min(1),
        company: text(120),
        line1: text(200).min(1),
        line2: text(200),
        city: text(100).min(1),
        region: z.enum(usRegions),
        postalCode: z
            .string()
            .trim()
            .regex(/^\d{5}(-\d{4})?$/, "Use a five-digit ZIP code or ZIP+4."),
        country: z.literal("US"),
        phone: text(30).refine(
            (value) =>
                value === "" ||
                (/^\+?[0-9 ().-]{7,30}$/.test(value) &&
                    value.replace(/\D/g, "").length >= 7),
            "Use a valid phone format.",
        ),
        instructions: z
            .string()
            .trim()
            .max(500)
            .refine(
                (value) => !value.includes(String.fromCharCode(0)),
                "Remove unsupported characters.",
            ),
        defaultShipping: z.boolean(),
        defaultBilling: z.boolean(),
    })
    .strict();

export type AddressFields = z.infer<typeof addressFields>;
export type SavedAddress = AddressFields & { id: string; revision: number };
export const addressCommand = z.discriminatedUnion("action", [
    z
        .object({
            action: z.literal("create"),
            ownerId: z.uuid(),
            id: z.uuid(),
            address: addressFields,
        })
        .strict(),
    z
        .object({
            action: z.literal("update"),
            ownerId: z.uuid(),
            id: z.uuid(),
            revision: z.number().int().positive(),
            address: addressFields,
        })
        .strict(),
    z
        .object({
            action: z.literal("delete"),
            ownerId: z.uuid(),
            id: z.uuid(),
            revision: z.number().int().positive(),
        })
        .strict(),
]);
