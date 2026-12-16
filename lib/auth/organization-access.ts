import { z } from "zod";
import type { PoolClient } from "pg";
import type { AccountSession, AuthDatabase } from "./session";
import { can, AccessDenied } from "./permissions";

type Role = "buyer" | "approver" | "organization-admin";

export async function withPurchasingAccess<T>(
    session: AccountSession | null,
    organizationId: string,
    write: boolean,
    run: (
        client: Pick<PoolClient, "query">,
        actor: string,
        roles: Role[],
        name: string,
    ) => Promise<T>,
    database: AuthDatabase,
) {
    if (!session || !z.uuid().safeParse(organizationId).success)
        throw new AccessDenied();
    const actor = session.user.id;
    const client = await database.connect();
    try {
        await client.query("BEGIN");
        const user = await client.query(
            "SELECT id FROM app_users WHERE id=$1 AND disabled_at IS NULL AND email_verified FOR SHARE",
            [actor],
        );
        if (!user.rows.length) throw new AccessDenied();
        // Membership and invitation writers take the same organization lock.
        const {
            rows: [org],
        } = await client.query<{ name: string }>(
            `SELECT name FROM organizations WHERE id=$1 FOR ${write ? "UPDATE" : "SHARE"}`,
            [organizationId],
        );
        if (!org) throw new AccessDenied();
        const roles = (
            await client.query<{ role: Role }>(
                "SELECT role FROM organization_memberships WHERE organization_id=$1 AND user_id=$2",
                [organizationId, actor],
            )
        ).rows.map(({ role }) => role);
        if (!roles.length) throw new AccessDenied();
        const result = await run(client, actor, roles, org.name);
        await client.query("COMMIT");
        return result;
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

// Call inside a transaction. Every membership/invitation writer locks the organization,
// so a delegated administrator cannot race removal of their own authority.
export async function requireOrganizationManagement(
    session: AccountSession | null,
    organizationId: string,
    client: Pick<PoolClient, "query">,
    role?: string,
) {
    if (!session || !z.uuid().safeParse(organizationId).success)
        throw new AccessDenied();
    const platform = can(session, "organizations:manage");

    if (!platform && role && !["buyer", "approver"].includes(role))
        throw new AccessDenied();
    const actor = await client.query(
        "SELECT issuer FROM app_users WHERE id=$1 AND disabled_at IS NULL AND email_verified=true FOR SHARE",
        [session.user.id],
    );

    if (!actor.rows.length) throw new AccessDenied();
    const org = await client.query(
        "SELECT id FROM organizations WHERE id=$1 FOR UPDATE",
        [organizationId],
    );

    if (!org.rows.length) throw new AccessDenied();
    if (!platform) {
        const membership = await client.query(
            "SELECT user_id FROM organization_memberships WHERE organization_id=$1 AND user_id=$2 AND role='organization-admin' FOR SHARE",
            [organizationId, session.user.id],
        );
        if (!membership.rows.length) throw new AccessDenied();
    }

    return { issuer: actor.rows[0].issuer as string, platform };
}
