import { AccessDenied } from "./auth/permissions";
import { withPurchasingAccess } from "./auth/organization-access";
import type { AccountSession, AuthDatabase } from "./auth/session";
import { db } from "./db";
import { listAddresses } from "./addresses";
import type { SavedAddress } from "./address-fields";
import {
    destinationCommand,
    type OrganizationDestination,
} from "./organization-destination-input";

type Reader = Pick<AuthDatabase, "query">;
type Policy = { required: boolean; revision: number };
export class DestinationConflict extends Error {}

export async function destinationPolicy(
    client: Reader,
    organizationId: string,
) {
    return (
        (
            await client.query<Policy>(
                "SELECT required,revision FROM organization_destination_policies WHERE organization_id=$1",
                [organizationId],
            )
        ).rows[0] ?? { required: false, revision: 0 }
    );
}

const destinationFields = "id,revision,address,shipping,billing,active";
async function readDestinations(
    client: Reader,
    organizationId: string,
    activeOnly: boolean,
) {
    return (
        await client.query<OrganizationDestination>(
            `SELECT ${destinationFields} FROM organization_checkout_destinations
         WHERE organization_id=$1 AND (active OR NOT $2) ORDER BY address->>'label',id`,
            [organizationId, activeOnly],
        )
    ).rows;
}

export function manageOrganizationDestinations(
    session: AccountSession,
    organizationId: string,
    database: AuthDatabase = db(),
) {
    return withPurchasingAccess(
        session,
        organizationId,
        false,
        async (client, _actor, roles, name) => {
            if (!roles.includes("organization-admin")) throw new AccessDenied();
            return {
                name,
                policy: await destinationPolicy(client, organizationId),
                destinations: await readDestinations(
                    client,
                    organizationId,
                    false,
                ),
            };
        },
        database,
    );
}

export function changeOrganizationDestinations(
    session: AccountSession,
    organizationId: string,
    input: unknown,
    database: AuthDatabase = db(),
) {
    const command = destinationCommand.parse(input);
    return withPurchasingAccess(
        session,
        organizationId,
        true,
        async (client, _actor, roles) => {
            if (!roles.includes("organization-admin")) throw new AccessDenied();
            if (command.action === "policy") {
                const current = await destinationPolicy(client, organizationId);
                if (current.required === command.required) return;
                if (current.revision !== command.revision)
                    throw new DestinationConflict(
                        "The destination policy changed. Reload before saving it.",
                    );
                if (command.required) {
                    const active = await readDestinations(
                        client,
                        organizationId,
                        true,
                    );
                    if (
                        !active.some(({ shipping }) => shipping) ||
                        !active.some(({ billing }) => billing)
                    )
                        throw new DestinationConflict(
                            "Add an active shipping destination and billing destination before enabling the policy.",
                        );
                }
                await client.query(
                    `INSERT INTO organization_destination_policies(organization_id,required) VALUES ($1,$2)
                 ON CONFLICT(organization_id) DO UPDATE SET required=$2,revision=organization_destination_policies.revision+1`,
                    [organizationId, command.required],
                );
                return;
            }
            if (!command.shipping && !command.billing)
                throw new DestinationConflict(
                    "Select shipping, billing, or both for this destination.",
                );
            const { id, revision, address, shipping, billing, active } =
                command;
            const fields = [
                id,
                organizationId,
                address,
                shipping,
                billing,
                active,
            ];
            const result =
                revision === 0
                    ? await client.query(
                          `INSERT INTO organization_checkout_destinations(id,organization_id,address,shipping,billing,active)
                 VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO NOTHING RETURNING id`,
                          fields,
                      )
                    : await client.query(
                          `UPDATE organization_checkout_destinations SET address=$3,shipping=$4,billing=$5,active=$6,revision=revision+1
                 WHERE id=$1 AND organization_id=$2 AND revision=$7 RETURNING id`,
                          [...fields, revision],
                      );
            if (result.rows.length) return;
            const replay = await client.query(
                `SELECT id FROM organization_checkout_destinations WHERE id=$1 AND organization_id=$2
             AND address=$3::jsonb AND shipping=$4 AND billing=$5 AND active=$6`,
                fields,
            );
            if (!replay.rows.length)
                throw new DestinationConflict(
                    "This destination is unavailable or changed. Reload the page before saving.",
                );
        },
        database,
    );
}

export async function checkoutDestinations(
    session: AccountSession,
    organizationId?: string,
    database: AuthDatabase = db(),
) {
    if (organizationId) {
        const shared = await withPurchasingAccess(
            session,
            organizationId,
            false,
            async (client, _actor, roles) => {
                if (!roles.includes("buyer")) throw new AccessDenied();
                const policy = await destinationPolicy(client, organizationId);
                return policy.required
                    ? {
                          policyRevision: policy.revision,
                          destinations: await readDestinations(
                              client,
                              organizationId,
                              true,
                          ),
                      }
                    : null;
            },
            database,
        );
        if (shared) {
            const addressOf = ({
                id,
                revision,
                address,
            }: OrganizationDestination): SavedAddress => ({
                ...address,
                id,
                revision,
                defaultShipping: false,
                defaultBilling: false,
            });
            return {
                shipping: shared.destinations
                    .filter(({ shipping }) => shipping)
                    .map(addressOf),
                billing: shared.destinations
                    .filter(({ billing }) => billing)
                    .map(addressOf),
                policyRevision: shared.policyRevision,
            };
        }
    }
    const { addresses } = await listAddresses(session, database);
    return {
        shipping: addresses,
        billing: addresses,
        policyRevision: undefined,
    };
}

// Confirmation calls this while holding the organization's shared lock.
export async function approvedOrganizationAddress(
    client: Reader,
    organizationId: string,
    purpose: "shipping" | "billing",
    selection: { id: string; revision: number },
) {
    const {
        rows: [destination],
    } = await client.query<Pick<OrganizationDestination, "address">>(
        `SELECT address FROM organization_checkout_destinations
         WHERE organization_id=$1 AND id=$2 AND revision=$3 AND active AND ${purpose === "shipping" ? "shipping" : "billing"}`,
        [organizationId, selection.id, selection.revision],
    );
    // Preserve the existing immutable order snapshots and exclude internal labels.
    if (!destination) return null;
    const {
        recipient,
        company,
        line1,
        line2,
        city,
        region,
        postalCode,
        country,
        phone,
        instructions,
    } = destination.address;
    const address = {
        recipient,
        company,
        line1,
        line2,
        city,
        region,
        postalCode,
        country,
    };
    return purpose === "shipping"
        ? { ...address, phone, instructions }
        : address;
}
