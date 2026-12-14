import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { createTestPostgres } from "./support/postgres";
import { changeOrganization } from "../lib/organization-management";
import {
    createInvitation,
    listInvitations,
    revokeInvitation,
    acceptInvitation,
    previewInvitation,
} from "../lib/invitations";
import { AccessDenied, can } from "../lib/auth/permissions";
import { OrganizationConflict } from "../lib/organization-management";
import type { AccountSession, AuthDatabase } from "../lib/auth/session";

test("delegated organization administrators can manage only buyer/approver access in their own live scope", async () => {
    const pg = createTestPostgres();
    const query = async (text: string, values?: unknown[]) => {
        const r = await pg.query(text, values);
        return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length };
    };

    const database = {
        query,
        connect: async () => ({ query, release() {} }),
    } as unknown as AuthDatabase;
    const platformId = randomUUID();
    const delegateId = randomUUID();
    const memberId = randomUUID();
    const outsideId = randomUUID();
    const orgA = randomUUID();
    const orgB = randomUUID();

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
    const platform = session(platformId, ["platform-admin"]);
    const delegate = session(delegateId);
    const recipient = session(memberId);

    try {
        for (const f of (await readdir(new URL("../db/", import.meta.url)))
            .filter((f) => f.endsWith(".sql"))
            .sort())
            await pg.exec(
                await readFile(new URL("../db/" + f, import.meta.url), "utf8"),
            );
        for (const [id, email] of [
            [platformId, "platform@example.invalid"],
            [delegateId, "delegate@example.invalid"],
            [memberId, "member@example.invalid"],
            [outsideId, "outside@example.invalid"],
        ])
            await query(
                "INSERT INTO app_users(id,issuer,subject,email,display_name,email_verified) VALUES ($1,'fixture',$3,$2,$2,true)",
                [id, email, id],
            );

        await changeOrganization(
            platform,
            {
                action: "create",
                organizationId: orgA,
                name: "Own organization",
                kind: "customer",
                email: "delegate@example.invalid",
            },
            database,
        );
        await changeOrganization(
            platform,
            {
                action: "create",
                organizationId: orgB,
                name: "Other organization",
                kind: "customer",
                email: "outside@example.invalid",
            },
            database,
        );

        delegate.organizations = [
            { id: orgB, name: "Forged membership", role: "organization-admin" },
        ];
        const grant = {
            action: "grant",
            organizationId: orgA,
            email: "member@example.invalid",
            role: "buyer",
        };

        assert.equal(
            (await changeOrganization(delegate, grant, database)).changed,
            true,
        );
        await changeOrganization(
            delegate,
            { ...grant, role: "approver" },
            database,
        );
        assert.equal(can(delegate, "workspace:view"), false);
        await assert.rejects(
            () =>
                changeOrganization(
                    delegate,
                    {
                        action: "create",
                        organizationId: randomUUID(),
                        name: "Escalation",
                        kind: "customer",
                        email: "delegate@example.invalid",
                    },
                    database,
                ),
            AccessDenied,
        );

        for (const action of ["grant", "revoke"])
            await assert.rejects(
                () =>
                    changeOrganization(
                        delegate,
                        { ...grant, action, role: "organization-admin" },
                        database,
                    ),
                AccessDenied,
            );

        await assert.rejects(() =>
            changeOrganization(
                delegate,
                { ...grant, role: "platform-admin" },
                database,
            ),
        );
        await assert.rejects(
            () =>
                changeOrganization(
                    delegate,
                    { ...grant, organizationId: orgB },
                    database,
                ),
            AccessDenied,
        );
        await assert.rejects(
            () =>
                changeOrganization(
                    { ...recipient, roles: ["organization-admin"] },
                    grant,
                    database,
                ),
            AccessDenied,
        );
        await changeOrganization(
            delegate,
            { ...grant, action: "revoke", role: "buyer" },
            database,
        );

        const draft = {
            organizationId: orgA,
            email: "member@example.invalid",
            role: "buyer",
        };

        await assert.rejects(
            () =>
                createInvitation(
                    delegate,
                    { ...draft, organizationId: orgB },
                    database,
                ),
            AccessDenied,
        );
        await assert.rejects(
            () =>
                createInvitation(
                    delegate,
                    { ...draft, role: "organization-admin" },
                    database,
                ),
            AccessDenied,
        );

        const issued = await createInvitation(delegate, draft, database);

        assert.equal(
            (await listInvitations(delegate, orgA, database)).invitations
                .length,
            1,
        );

        await assert.rejects(
            () => listInvitations(delegate, orgB, database),
            AccessDenied,
        );
        await acceptInvitation(recipient, issued.token, database);

        const pending = await createInvitation(
            delegate,
            { ...draft, role: "approver" },
            database,
        );
        assert.equal(
            (await previewInvitation(recipient, pending.token, database))
                .organization,
            "Own organization",
        );

        await query("UPDATE app_users SET disabled_at=now() WHERE id=$1", [
            delegateId,
        ]);
        await assert.rejects(
            () => acceptInvitation(recipient, pending.token, database),
            OrganizationConflict,
        );
        await assert.rejects(
            () =>
                createInvitation(
                    delegate,
                    { ...draft, email: "new@example.invalid" },
                    database,
                ),
            AccessDenied,
        );
        await query("UPDATE app_users SET disabled_at=NULL WHERE id=$1", [
            delegateId,
        ]);
        const cancellable = await createInvitation(
            delegate,
            { ...draft, email: "cancel@example.invalid" },
            database,
        );
        await assert.rejects(
            () =>
                revokeInvitation(
                    delegate,
                    { id: cancellable.id, organizationId: orgB },
                    database,
                ),
            AccessDenied,
        );
        await revokeInvitation(
            delegate,
            { id: cancellable.id, organizationId: orgA },
            database,
        );
        await changeOrganization(
            platform,
            {
                action: "grant",
                organizationId: orgA,
                email: "platform@example.invalid",
                role: "organization-admin",
            },
            database,
        );
        await changeOrganization(
            platform,
            {
                action: "revoke",
                organizationId: orgA,
                email: "delegate@example.invalid",
                role: "organization-admin",
            },
            database,
        );
        await assert.rejects(
            () => changeOrganization(delegate, grant, database),
            AccessDenied,
        );
        await assert.rejects(
            () => listInvitations(delegate, orgA, database),
            AccessDenied,
        );
        await assert.rejects(
            () => acceptInvitation(recipient, pending.token, database),
            OrganizationConflict,
        );

        assert.equal(
            (await listInvitations(platform, orgA, database)).invitations.find(
                (i) => i.id === pending.id,
            )?.status,
            "Revoked",
        );

        // Restoring administrator access does not resurrect links revoked during offboarding.
        await changeOrganization(
            platform,
            {
                action: "grant",
                organizationId: orgA,
                email: "delegate@example.invalid",
                role: "organization-admin",
            },
            database,
        );
        await assert.rejects(
            () => acceptInvitation(recipient, pending.token, database),
            OrganizationConflict,
        );
    } finally {
        await pg.close();
    }
});
