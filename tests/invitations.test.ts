import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID, createHash } from "node:crypto";
import { createTestPostgres } from "./support/postgres";
import {
    createInvitation,
    previewInvitation,
    acceptInvitation,
    revokeInvitation,
    listInvitations,
} from "../lib/invitations";
import { AccessDenied } from "../lib/auth/permissions";
import { OrganizationConflict } from "../lib/organization-management";
import { safeReturnTo } from "../lib/auth/settings";
import type { AccountSession, AuthDatabase } from "../lib/auth/session";

test("invitation returns are limited to the static acceptance page", () => {
    assert.equal(safeReturnTo("/invite"), "/invite");
    for (const target of [
        "/invite#secret",
        "/invite?next=https://other.invalid",
        "//invite",
        "https://other.invalid/invite",
    ])
        assert.equal(safeReturnTo(target), "/account");
});

test("invitations enforce hash storage, permissions, verified identity, expiry, revocation, single acceptance and atomic auditing", async () => {
    const pg = createTestPostgres();
    let failAudit = false;
    const query = async (text: string, values?: unknown[]) => {
        if (
            failAudit &&
            text.startsWith("INSERT INTO organization_invitation_events")
        ) {
            throw Error("Injected audit outage");
        }

        const result = await pg.query(text, values);
        return {
            rows: result.rows,
            rowCount: result.affectedRows ?? result.rows.length,
        };
    };

    const database = {
        query,
        connect: async () => ({ query, release() {} }),
    } as unknown as AuthDatabase;

    const ownerId = randomUUID();
    const recipientId = randomUUID();
    const foreignId = randomUUID();
    const wrongId = randomUUID();
    const organizationId = randomUUID();

    const session = (id: string, roles: string[] = []): AccountSession => ({
        user: {
            id,
            name: "Fixture",
            email: "fixture@example.invalid",
            emailVerified: true,
        },
        roles,
        organizations: [],
    });

    const owner = session(ownerId, ["platform-admin"]);
    const recipient = session(recipientId);
    const foreign = session(foreignId);
    const wrong = session(wrongId);

    try {
        for (const file of (await readdir(new URL("../db/", import.meta.url)))
            .filter((file) => file.endsWith(".sql"))
            .sort())
            await pg.exec(
                await readFile(
                    new URL("../db/" + file, import.meta.url),
                    "utf8",
                ),
            );
        for (const [id, issuer, email] of [
            [ownerId, "fixture", "owner@example.invalid"],
            [recipientId, "fixture", "recipient@example.invalid"],
            [foreignId, "other", "recipient@example.invalid"],
            [wrongId, "fixture", "wrong@example.invalid"],
        ])
            await query(
                "INSERT INTO app_users(id,issuer,subject,email,display_name,email_verified) VALUES ($1,$2,$4,$3,$3,true)",
                [id, issuer, email, id],
            );

        await query(
            "INSERT INTO organizations(id,name,kind) VALUES ($1,'Invitation fixture','customer')",
            [organizationId],
        );

        const input = {
            organizationId,
            email: "RECIPIENT@example.invalid",
            role: "buyer",
        };

        for (const roles of [
            ["support"],
            ["organization-admin"],
            ["buyer"],
            [],
        ])
            await assert.rejects(
                () => createInvitation({ ...owner, roles }, input, database),
                AccessDenied,
            );
        await assert.rejects(() =>
            createInvitation(
                owner,
                { ...input, role: "platform-admin" },
                database,
            ),
        );
        failAudit = true;

        await assert.rejects(() => createInvitation(owner, input, database));
        failAudit = false;

        assert.equal(
            (await query("SELECT * FROM organization_invitations")).rows.length,
            0,
        );
        const invite = await createInvitation(owner, input, database);

        assert.equal(
            (await previewInvitation(recipient, invite.token, database))
                .organization,
            "Invitation fixture",
        );

        await assert.rejects(
            () => previewInvitation(wrong, invite.token, database),
            OrganizationConflict,
        );
        assert.equal(
            (await query("SELECT * FROM organization_memberships")).rows.length,
            0,
        );
        const stored = (
            await query(
                "SELECT token_hash FROM organization_invitations WHERE id=$1",
                [invite.id],
            )
        ).rows[0] as { token_hash: string };
        assert.ok(stored.token_hash !== invite.token);
        assert.ok(
            stored.token_hash ===
                createHash("sha256").update(invite.token).digest("hex"),
        );

        await assert.rejects(
            () => createInvitation(owner, input, database),
            OrganizationConflict,
        );
        await assert.rejects(
            () => acceptInvitation(null, invite.token, database),
            AccessDenied,
        );
        await assert.rejects(
            () => acceptInvitation(foreign, invite.token, database),
            OrganizationConflict,
        );
        await assert.rejects(
            () => acceptInvitation(wrong, invite.token, database),
            OrganizationConflict,
        );
        await query("UPDATE app_users SET email_verified=false WHERE id=$1", [
            recipientId,
        ]);
        await assert.rejects(
            () => acceptInvitation(recipient, invite.token, database),
            AccessDenied,
        );
        await query(
            "UPDATE app_users SET email_verified=true,disabled_at=now() WHERE id=$1",
            [recipientId],
        );
        await assert.rejects(
            () => acceptInvitation(recipient, invite.token, database),
            AccessDenied,
        );
        await query("UPDATE app_users SET disabled_at=NULL WHERE id=$1", [
            recipientId,
        ]);

        failAudit = true;
        await assert.rejects(() =>
            acceptInvitation(recipient, invite.token, database),
        );

        failAudit = false;
        assert.equal(
            (await query("SELECT * FROM organization_memberships")).rows.length,
            0,
        );
        assert.equal(
            (await acceptInvitation(recipient, invite.token, database))
                .alreadyAccepted,
            false,
        );
        assert.equal(
            (await acceptInvitation(recipient, invite.token, database))
                .alreadyAccepted,
            true,
        );
        assert.equal(
            (await query("SELECT * FROM organization_invitation_events")).rows
                .length,
            2,
        );
        assert.equal(
            (await query("SELECT * FROM organization_audit_events")).rows
                .length,
            1,
        );

        await assert.rejects(
            () =>
                revokeInvitation(
                    owner,
                    { id: invite.id, organizationId },
                    database,
                ),
            OrganizationConflict,
        );
        await query("DELETE FROM organization_memberships");
        await acceptInvitation(recipient, invite.token, database);

        assert.equal(
            (await query("SELECT * FROM organization_memberships")).rows.length,
            0,
            "An accepted token cannot restore later-removed membership",
        );
        const revoked = await createInvitation(
            owner,
            { ...input, role: "approver" },
            database,
        );

        await assert.rejects(
            () =>
                revokeInvitation(
                    { ...owner, roles: ["support"] },
                    { id: revoked.id, organizationId },
                    database,
                ),
            AccessDenied,
        );
        await assert.rejects(
            () =>
                revokeInvitation(
                    owner,
                    { id: revoked.id, organizationId: randomUUID() },
                    database,
                ),
            AccessDenied,
        );
        await revokeInvitation(
            owner,
            { id: revoked.id, organizationId },
            database,
        );
        await revokeInvitation(
            owner,
            { id: revoked.id, organizationId },
            database,
        );
        await assert.rejects(
            () => acceptInvitation(recipient, revoked.token, database),
            OrganizationConflict,
        );

        const expired = await createInvitation(
            owner,
            { ...input, role: "organization-admin" },
            database,
        );

        await query(
            "UPDATE organization_invitations SET expires_at=now()-interval '1 second' WHERE id=$1",
            [expired.id],
        );
        await assert.rejects(
            () => acceptInvitation(recipient, expired.token, database),
            OrganizationConflict,
        );
        await assert.rejects(
            () => acceptInvitation(recipient, "a".repeat(43), database),
            OrganizationConflict,
        );
        await assert.rejects(
            () => listInvitations(recipient, organizationId, database),
            AccessDenied,
        );

        const list = await listInvitations(owner, organizationId, database);

        assert.deepEqual(
            new Set(list.invitations.map((i) => i.status)),
            new Set(["Accepted", "Revoked", "Expired"]),
        );
        assert.ok(
            list.invitations.every(
                (i) => !("token" in i) && !("token_hash" in i),
            ),
        );
    } finally {
        await pg.close();
    }
});
