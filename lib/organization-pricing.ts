import type { AccountSession } from "./auth/session";

export type OrganizationPricing = { organizationId: string; userId: string };

export function resolveOrganizationPricing(
    session: AccountSession | null,
    requested: string | null | undefined,
) {
    const organizations =
        session?.organizations
            .filter(({ role }) => role === "buyer")
            .map(({ id, name }) => ({ id, name })) ?? [];
    const organization = requested
        ? organizations.find(({ id }) => id === requested)
        : organizations.length === 1
          ? organizations[0]
          : undefined;
    return {
        organizations,
        scope:
            session && organization
                ? { organizationId: organization.id, userId: session.user.id }
                : null,
    };
}

// Recheck membership in the same statement that reads private prices.
export function authorizedPricing(organization: string, user: string) {
    return `SELECT m.organization_id FROM organization_memberships m
            JOIN app_users u ON u.id=m.user_id
            WHERE m.organization_id=${organization} AND m.user_id=${user} AND m.role='buyer'
              AND u.disabled_at IS NULL AND u.email_verified`;
}
