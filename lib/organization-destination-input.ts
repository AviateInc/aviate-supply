import { z } from "zod";
import { addressFields } from "./address-fields";

const organizationAddress = addressFields.omit({
    defaultShipping: true,
    defaultBilling: true,
});
export const destinationCommand = z.discriminatedUnion("action", [
    z
        .object({
            action: z.literal("policy"),
            revision: z.number().int().nonnegative(),
            required: z.boolean(),
        })
        .strict(),
    z
        .object({
            action: z.literal("save"),
            id: z.uuid(),
            revision: z.number().int().nonnegative(),
            address: organizationAddress,
            shipping: z.boolean(),
            billing: z.boolean(),
            active: z.boolean(),
        })
        .strict(),
]);

export type OrganizationDestination = Omit<
    Extract<z.infer<typeof destinationCommand>, { action: "save" }>,
    "action"
>;
