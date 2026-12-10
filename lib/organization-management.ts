import { requireOrganizationManagement } from "./auth/organization-access";
import { z } from "zod";
import { db } from "./db";
import type { AccountSession, AuthDatabase } from "./auth/session";
import { AccessDenied, requirePermission } from "./auth/permissions";
const role = z.enum(["buyer", "approver", "organization-admin"]);
const member = { organizationId: z.uuid(), email: z.email().max(320), role };
export const organizationCommand = z.discriminatedUnion("action", [
    z
        .object({
            action: z.literal("create"),
            organizationId: z.uuid(),
            name: z.string().trim().min(2).max(180),
            kind: z.enum(["customer", "buyer"]),
            email: z.email().max(320),
        })
        .strict(),
    z.object({ action: z.literal("grant"), ...member }).strict(),
    z.object({ action: z.literal("revoke"), ...member }).strict(),
]);
export class OrganizationConflict extends Error {}
export async function changeOrganization(
    session: AccountSession | null,
    input: unknown,
    database?: AuthDatabase,
) {
    if (!session) throw new AccessDenied();
    const command = organizationCommand.parse(input);
    if (command.action === "create")
        requirePermission(session, "organizations:manage");
    const client = await (database ?? db()).connect();
    try {
        await client.query("BEGIN");
        const actor = await client.query(
            "SELECT issuer FROM app_users WHERE id=$1 AND disabled_at IS NULL AND email_verified=true FOR SHARE",
            [session!.user.id],
        );
        if (!actor.rows.length) throw new AccessDenied();
        if (command.action !== "create")
            await requireOrganizationManagement(
                session,
                command.organizationId,
                client,
                command.role,
            );
        const target = await client.query(
            "SELECT id FROM app_users WHERE issuer=$1 AND lower(email)=lower($2) AND ($3::boolean OR (email_verified=true AND disabled_at IS NULL)) ORDER BY id LIMIT 2 FOR SHARE",
            [actor.rows[0].issuer, command.email, command.action === "revoke"],
        );
        if (target.rows.length !== 1)
            throw new OrganizationConflict(
                "Use the email of one active, verified user who has signed in to Aviate Supply.",
            );
        const userId = target.rows[0].id;
        const audit = async (action: string, assignedRole: string) =>
            client.query(
                "INSERT INTO organization_audit_events(organization_id,actor_user_id,target_user_id,action,role) VALUES ($1,$2,$3,$4,$5)",
                [
                    command.organizationId,
                    session!.user.id,
                    userId,
                    action,
                    assignedRole,
                ],
            );
        let changed = false;
        if (command.action === "create") {
            const created = await client.query(
                "INSERT INTO organizations(id,name,kind) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id",
                [command.organizationId, command.name, command.kind],
            );
            if (created.rows.length) {
                await client.query(
                    "INSERT INTO organization_memberships(user_id,organization_id,role) VALUES ($1,$2,'organization-admin')",
                    [userId, command.organizationId],
                );
                await audit("organization-created", "organization-admin");
                changed = true;
            } else {
                const existing = await client.query(
                    "SELECT o.id FROM organizations o JOIN organization_audit_events a ON a.organization_id=o.id WHERE o.id=$1 AND o.name=$2 AND o.kind=$3 AND a.action='organization-created' AND a.actor_user_id=$4 AND a.target_user_id=$5",
                    [
                        command.organizationId,
                        command.name,
                        command.kind,
                        session!.user.id,
                        userId,
                    ],
                );
                if (!existing.rows.length)
                    throw new OrganizationConflict(
                        "This request conflicts with an existing organization. Refresh and try again.",
                    );
            }
        } else {
            // Serialize all membership changes within this organization, including last-administrator checks.
            const org = await client.query(
                "SELECT id FROM organizations WHERE id=$1 FOR UPDATE",
                [command.organizationId],
            );
            if (!org.rows.length)
                throw new OrganizationConflict("Organization not found.");
            if (command.action === "grant") {
                const added = await client.query(
                    "INSERT INTO organization_memberships(user_id,organization_id,role) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING user_id",
                    [userId, command.organizationId, command.role],
                );
                changed = added.rows.length > 0;
                if (changed) await audit("role-granted", command.role);
            } else {
                const existing = await client.query(
                    "SELECT user_id FROM organization_memberships WHERE user_id=$1 AND organization_id=$2 AND role=$3",
                    [userId, command.organizationId, command.role],
                );
                if (existing.rows.length) {
                    if (command.role === "organization-admin") {
                        const remaining = await client.query(
                            "SELECT m.user_id FROM organization_memberships m JOIN app_users u ON u.id=m.user_id WHERE m.organization_id=$1 AND m.role='organization-admin' AND m.user_id<>$2 AND u.disabled_at IS NULL AND u.email_verified=true LIMIT 1",
                            [command.organizationId, userId],
                        );
                        if (!remaining.rows.length)
                            throw new OrganizationConflict(
                                "Add another active organization administrator before removing this role.",
                            );
                    }
                    await client.query(
                        "DELETE FROM organization_memberships WHERE user_id=$1 AND organization_id=$2 AND role=$3",
                        [userId, command.organizationId, command.role],
                    );
                    await audit("role-revoked", command.role);
                    if (command.role === "organization-admin") {
                        const cancelled = await client.query(
                            "UPDATE organization_invitations SET revoked_at=now() WHERE organization_id=$1 AND created_by=$2 AND delegated=true AND accepted_at IS NULL AND revoked_at IS NULL RETURNING id",
                            [command.organizationId, userId],
                        );
                        for (const invite of cancelled.rows)
                            await client.query(
                                "INSERT INTO organization_invitation_events(invitation_id,actor_user_id,action) VALUES ($1,$2,'revoked')",
                                [invite.id, session.user.id],
                            );
                    }
                    changed = true;
                }
            }
        }
        await client.query("COMMIT");
        return { organizationId: command.organizationId, changed };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}
export async function managedOrganization(
    session: AccountSession | null,
    id: string,
    database?: AuthDatabase,
) {
    requirePermission(session, "organizations:manage");
    if (!z.uuid().safeParse(id).success) throw new AccessDenied();
    const store = database ?? db();
    const organization = await store.query(
        "SELECT id,name,kind FROM organizations WHERE id=$1",
        [id],
    );
    if (!organization.rows.length) throw new AccessDenied();
    const members = await store.query(
        "SELECT u.id,u.display_name AS name,u.email,u.disabled_at IS NOT NULL AS disabled,array_agg(m.role ORDER BY m.role) AS roles FROM organization_memberships m JOIN app_users u ON u.id=m.user_id WHERE m.organization_id=$1 GROUP BY u.id ORDER BY u.display_name,u.id LIMIT 101",
        [id],
    );
    const events = await store.query(
        "SELECT a.id::text,a.action,a.role,a.created_at,actor.display_name AS actor,target.display_name AS target FROM organization_audit_events a JOIN app_users actor ON actor.id=a.actor_user_id JOIN app_users target ON target.id=a.target_user_id WHERE a.organization_id=$1 ORDER BY a.id DESC LIMIT 25",
        [id],
    );
    return {
        organization: organization.rows[0] as {
            id: string;
            name: string;
            kind: string;
        },
        members: members.rows.slice(0, 100) as {
            id: string;
            name: string;
            email: string;
            disabled: boolean;
            roles: string[];
        }[],
        hasMore: members.rows.length > 100,
        events: events.rows as {
            id: string;
            action: string;
            role: string;
            created_at: Date;
            actor: string;
            target: string;
        }[],
    };
}
