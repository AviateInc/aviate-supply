import { requireOrganizationManagement } from "./auth/organization-access";
import { randomBytes, createHash } from "node:crypto";
import { z } from "zod";
import { db } from "./db";
import type { AccountSession, AuthDatabase } from "./auth/session";
import { AccessDenied } from "./auth/permissions";
import { OrganizationConflict } from "./organization-management";
export const invitationToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const draft = z
    .object({
        organizationId: z.uuid(),
        email: z
            .email()
            .max(320)
            .transform((value) => value.toLowerCase()),
        role: z.enum(["buyer", "approver", "organization-admin"]),
    })
    .strict();
const hash = (token: string) =>
    createHash("sha256").update(token).digest("hex");
export async function createInvitation(
    session: AccountSession | null,
    input: unknown,
    database?: AuthDatabase,
) {
    if (!session) throw new AccessDenied();
    const command = draft.parse(input);
    const client = await (database ?? db()).connect();
    try {
        await client.query("BEGIN");
        const actor = await client.query(
            "SELECT issuer FROM app_users WHERE id=$1 AND disabled_at IS NULL AND email_verified=true FOR SHARE",
            [session!.user.id],
        );
        if (!actor.rows.length) throw new AccessDenied();
        const org = await client.query(
            "SELECT id FROM organizations WHERE id=$1 FOR UPDATE",
            [command.organizationId],
        );
        if (!org.rows.length) throw new AccessDenied();
        const scope = await requireOrganizationManagement(
            session,
            command.organizationId,
            client,
            command.role,
        );
        const duplicate = await client.query(
            "SELECT id FROM organization_invitations WHERE organization_id=$1 AND email=$2 AND role=$3 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at>now()",
            [command.organizationId, command.email, command.role],
        );
        if (duplicate.rows.length)
            throw new OrganizationConflict(
                "A pending invitation already exists for this email and role. Revoke it before creating another.",
            );
        const token = randomBytes(32).toString("base64url");
        const result = await client.query(
            "INSERT INTO organization_invitations(organization_id,issuer,email,role,token_hash,created_by,delegated) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id",
            [
                command.organizationId,
                actor.rows[0].issuer,
                command.email,
                command.role,
                hash(token),
                session!.user.id,
                !scope.platform,
            ],
        );
        await client.query(
            "INSERT INTO organization_invitation_events(invitation_id,actor_user_id,action) VALUES ($1,$2,'created')",
            [result.rows[0].id, session!.user.id],
        );
        await client.query("COMMIT");
        return { id: result.rows[0].id as string, token };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}
export async function revokeInvitation(
    session: AccountSession | null,
    input: unknown,
    database?: AuthDatabase,
) {
    if (!session) throw new AccessDenied();
    const { id, organizationId } = z
        .object({ id: z.uuid(), organizationId: z.uuid() })
        .strict()
        .parse(input);
    const client = await (database ?? db()).connect();
    try {
        await client.query("BEGIN");
        const actor = await client.query(
            "SELECT id FROM app_users WHERE id=$1 AND disabled_at IS NULL AND email_verified=true FOR SHARE",
            [session!.user.id],
        );
        if (!actor.rows.length) throw new AccessDenied();
        await client.query(
            "SELECT id FROM organizations WHERE id=$1 FOR UPDATE",
            [organizationId],
        );
        const result = await client.query(
            "SELECT accepted_at,revoked_at,role FROM organization_invitations WHERE id=$1 AND organization_id=$2 FOR UPDATE",
            [id, organizationId],
        );
        if (!result.rows.length) throw new AccessDenied();
        await requireOrganizationManagement(
            session,
            organizationId,
            client,
            result.rows[0].role,
        );
        if (result.rows[0].accepted_at)
            throw new OrganizationConflict(
                "This invitation has already been accepted. Manage the membership instead.",
            );
        if (!result.rows[0].revoked_at) {
            await client.query(
                "UPDATE organization_invitations SET revoked_at=now() WHERE id=$1",
                [id],
            );
            await client.query(
                "INSERT INTO organization_invitation_events(invitation_id,actor_user_id,action) VALUES ($1,$2,'revoked')",
                [id, session!.user.id],
            );
        }
        await client.query("COMMIT");
        return { revoked: true };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}
export async function acceptInvitation(
    session: AccountSession | null,
    raw: unknown,
    database?: AuthDatabase,
) {
    if (!session) throw new AccessDenied();
    const token = invitationToken.parse(raw);
    const client = await (database ?? db()).connect();
    try {
        await client.query("BEGIN");
        const actor = await client.query(
            "SELECT issuer,email FROM app_users WHERE id=$1 AND disabled_at IS NULL AND email_verified=true FOR SHARE",
            [session.user.id],
        );
        if (!actor.rows.length) throw new AccessDenied();
        const location = await client.query(
            "SELECT organization_id FROM organization_invitations WHERE token_hash=$1",
            [hash(token)],
        );
        if (!location.rows.length)
            throw new OrganizationConflict(
                "This invitation is unavailable. Ask your administrator for a new link.",
            );
        const organizationId = location.rows[0].organization_id;
        await client.query(
            "SELECT id FROM organizations WHERE id=$1 FOR UPDATE",
            [organizationId],
        );
        const result = await client.query(
            "SELECT *,expires_at>now() AS valid FROM organization_invitations WHERE token_hash=$1 FOR UPDATE",
            [hash(token)],
        );
        const invite = result.rows[0];
        if (
            invite.issuer !== actor.rows[0].issuer ||
            invite.email !== actor.rows[0].email.toLowerCase()
        )
            throw new OrganizationConflict(
                "Sign in with the verified email address this invitation was created for.",
            );
        if (invite.accepted_at) {
            if (invite.accepted_by !== session.user.id)
                throw new AccessDenied();
            await client.query("COMMIT");
            return { organizationId, alreadyAccepted: true };
        }
        if (invite.delegated) {
            const authority = await client.query(
                "SELECT u.id FROM app_users u JOIN organization_memberships m ON m.user_id=u.id WHERE u.id=$1 AND u.disabled_at IS NULL AND u.email_verified=true AND m.organization_id=$2 AND m.role='organization-admin' FOR SHARE OF u",
                [invite.created_by, organizationId],
            );
            if (!authority.rows.length)
                throw new OrganizationConflict(
                    "This invitation is no longer available. Ask your organization administrator for a new link.",
                );
        }
        if (invite.revoked_at || !invite.valid)
            throw new OrganizationConflict(
                "This invitation is unavailable. Ask your administrator for a new link.",
            );
        const inserted = await client.query(
            "INSERT INTO organization_memberships(user_id,organization_id,role) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING user_id",
            [session.user.id, organizationId, invite.role],
        );
        if (inserted.rows.length)
            await client.query(
                "INSERT INTO organization_audit_events(organization_id,actor_user_id,target_user_id,action,role) VALUES ($1,$2,$2,'role-granted',$3)",
                [organizationId, session.user.id, invite.role],
            );
        await client.query(
            "UPDATE organization_invitations SET accepted_at=now(),accepted_by=$2 WHERE id=$1",
            [invite.id, session.user.id],
        );
        await client.query(
            "INSERT INTO organization_invitation_events(invitation_id,actor_user_id,action) VALUES ($1,$2,'accepted')",
            [invite.id, session.user.id],
        );
        await client.query("COMMIT");
        return { organizationId, alreadyAccepted: false };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}
export async function listInvitations(
    session: AccountSession | null,
    organizationId: string,
    database?: AuthDatabase,
) {
    if (!session) throw new AccessDenied();
    z.uuid().parse(organizationId);
    const client = await (database ?? db()).connect();
    try {
        await client.query("BEGIN");
        await requireOrganizationManagement(session, organizationId, client);
        const invitations = await client.query(
            "SELECT id,email,role,expires_at,CASE WHEN accepted_at IS NOT NULL THEN 'Accepted' WHEN revoked_at IS NOT NULL THEN 'Revoked' WHEN expires_at<=now() THEN 'Expired' WHEN delegated AND NOT EXISTS (SELECT 1 FROM organization_memberships m JOIN app_users u ON u.id=m.user_id WHERE m.organization_id=organization_invitations.organization_id AND m.user_id=organization_invitations.created_by AND m.role='organization-admin' AND u.disabled_at IS NULL AND u.email_verified=true) THEN 'Unavailable' ELSE 'Pending' END AS status FROM organization_invitations WHERE organization_id=$1 ORDER BY created_at DESC,id LIMIT 25",
            [organizationId],
        );
        const events = await client.query(
            "SELECT e.id::text,e.action,e.created_at,u.display_name AS actor,i.email FROM organization_invitation_events e JOIN organization_invitations i ON i.id=e.invitation_id JOIN app_users u ON u.id=e.actor_user_id WHERE i.organization_id=$1 ORDER BY e.id DESC LIMIT 25",
            [organizationId],
        );
        await client.query("COMMIT");
        return {
            invitations: invitations.rows as {
                id: string;
                email: string;
                role: string;
                expires_at: Date;
                status: string;
            }[],
            events: events.rows as {
                id: string;
                action: string;
                created_at: Date;
                actor: string;
                email: string;
            }[],
        };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

export async function previewInvitation(
    session: AccountSession | null,
    raw: unknown,
    database?: AuthDatabase,
) {
    if (!session) throw new AccessDenied();
    const token = invitationToken.parse(raw);
    const result = await (database ?? db()).query(
        "SELECT o.name,i.role,i.accepted_at,i.accepted_by,i.revoked_at,i.expires_at>now() AS valid FROM organization_invitations i JOIN organizations o ON o.id=i.organization_id JOIN app_users u ON u.id=$2 AND u.issuer=i.issuer AND lower(u.email)=i.email AND u.email_verified=true AND u.disabled_at IS NULL WHERE i.token_hash=$1 AND (NOT i.delegated OR EXISTS (SELECT 1 FROM organization_memberships m JOIN app_users inviter ON inviter.id=m.user_id WHERE m.organization_id=i.organization_id AND m.user_id=i.created_by AND m.role='organization-admin' AND inviter.disabled_at IS NULL AND inviter.email_verified=true))",
        [hash(token), session.user.id],
    );
    const invite = result.rows[0];
    if (
        !invite ||
        invite.revoked_at ||
        (!invite.accepted_at && !invite.valid) ||
        (invite.accepted_at && invite.accepted_by !== session.user.id)
    )
        throw new OrganizationConflict(
            "This invitation is unavailable for this account. Sign in with the intended verified email or ask for a new link.",
        );
    return {
        organization: invite.name as string,
        role: invite.role as string,
        alreadyAccepted: !!invite.accepted_at,
    };
}
