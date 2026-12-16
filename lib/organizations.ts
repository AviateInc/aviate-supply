import { db } from "./db";
import type { AccountSession, AuthDatabase } from "./auth/session";
import { AccessDenied, requirePermission } from "./auth/permissions";

export async function organizationDirectory(
    session: AccountSession | null,
    page = 1,
    database?: AuthDatabase,
) {
    requirePermission(session, "organizations:read");
    const current =
        Number.isSafeInteger(page) && page > 0 ? Math.min(page, 100000) : 1;
    const result = await (database ?? db()).query(
        "SELECT o.id,o.name,o.kind,count(DISTINCT m.user_id)::int AS members FROM organizations o LEFT JOIN organization_memberships m ON m.organization_id=o.id GROUP BY o.id ORDER BY o.name,o.id LIMIT 26 OFFSET $1",
        [(current - 1) * 25],
    );

    return {
        organizations: result.rows.slice(0, 25) as {
            id: string;
            name: string;
            kind: string;
            members: number;
        }[],
        page: current,
        hasNext: result.rows.length > 25,
    };
}

export async function businessAccount(
    session: AccountSession | null,
    organizationId: string,
    database?: AuthDatabase,
) {
    if (
        !session ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            organizationId,
        )
    )
        throw new AccessDenied();

    // Recheck the acting user's membership in SQL; do not trust a supplied organization or cached membership.
    const result = await (database ?? db()).query(
        "SELECT o.id,o.name,o.kind,array_agg(m.role ORDER BY m.role) AS roles FROM organizations o JOIN organization_memberships m ON m.organization_id=o.id JOIN app_users u ON u.id=m.user_id WHERE o.id=$1 AND m.user_id=$2 AND u.disabled_at IS NULL AND u.email_verified GROUP BY o.id",
        [organizationId, session.user.id],
    );

    if (!result.rows.length) throw new AccessDenied();

    const organization = result.rows[0] as {
        id: string;
        name: string;
        kind: string;
        roles: string[];
    };

    let members: {
        id: string;
        name: string;
        email: string;
        roles: string[];
    }[] = [];

    if (organization.roles.includes("organization-admin")) {
        const people = await (database ?? db()).query(
            "SELECT u.id,u.display_name AS name,u.email,array_agg(m.role ORDER BY m.role) AS roles FROM organization_memberships m JOIN app_users u ON u.id=m.user_id WHERE m.organization_id=$1 AND EXISTS (SELECT 1 FROM organization_memberships actor JOIN app_users a ON a.id=actor.user_id WHERE actor.organization_id=m.organization_id AND actor.user_id=$2 AND actor.role='organization-admin' AND a.disabled_at IS NULL AND a.email_verified) GROUP BY u.id ORDER BY u.display_name,u.id LIMIT 101",
            [organizationId, session.user.id],
        );
        members = people.rows;
    }

    return {
        organization,
        members: members.slice(0, 100),
        hasMoreMembers: members.length > 100,
    };
}
