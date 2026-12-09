import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import {
    changeOrganization,
    managedOrganization,
    OrganizationConflict,
} from "../lib/organization-management";
import { AccessDenied } from "../lib/auth/permissions";
import { businessAccount } from "../lib/organizations";
import type { AuthDatabase, AccountSession } from "../lib/auth/session";

test("organization management is atomic, audited, replay-safe and cannot grant platform roles", async () => {
    const pg = new PGlite();
    let failAudit = false;
    const query = async (text: string, values?: unknown[]) => {
        if (
            failAudit &&
            text.startsWith("INSERT INTO organization_audit_events")
        )
            throw Error("Injected audit outage");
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
    const actorId = randomUUID(),
        secondId = randomUUID(),
        otherIssuer = randomUUID(),
        orgId = randomUUID();
    const session: AccountSession = {
        user: {
            id: actorId,
            name: "Admin",
            email: "admin@example.invalid",
            emailVerified: true,
        },
        roles: ["platform-admin"],
        organizations: [],
    };
    try {
        for (const file of [
            "001-foundation.sql",
            "002-identity.sql",
            "003-backchannel-logout.sql",
            "004-organization-audit.sql",
        ])
            await pg.exec(
                await readFile(
                    new URL("../db/" + file, import.meta.url),
                    "utf8",
                ),
            );
        for (const [id, issuer, subject, email] of [
            [actorId, "fixture", "admin", "admin@example.invalid"],
            [secondId, "fixture", "second", "member@example.invalid"],
            [otherIssuer, "other", "third", "foreign@example.invalid"],
        ])
            await query(
                "INSERT INTO app_users(id,issuer,subject,email,display_name,email_verified) VALUES ($1,$2,$3,$4,$4,true)",
                [id, issuer, subject, email],
            );
        const create = {
            action: "create",
            organizationId: orgId,
            name: "Fixture account",
            kind: "customer",
            email: session.user.email,
        };
        for (const roles of [
            ["support"],
            ["organization-admin"],
            ["buyer"],
            [],
        ])
            await assert.rejects(
                () =>
                    changeOrganization({ ...session, roles }, create, database),
                AccessDenied,
            );
        await assert.rejects(
            () =>
                changeOrganization(
                    session,
                    { ...create, email: "foreign@example.invalid" },
                    database,
                ),
            OrganizationConflict,
        );
        assert.equal(
            (await changeOrganization(session, create, database)).changed,
            true,
        );
        assert.equal(
            (await changeOrganization(session, create, database)).changed,
            false,
        );
        await assert.rejects(
            () =>
                changeOrganization(
                    session,
                    { ...create, name: "Conflict" },
                    database,
                ),
            OrganizationConflict,
        );
        const member = {
            organizationId: orgId,
            email: "member@example.invalid",
            role: "buyer",
        };
        await assert.rejects(() =>
            changeOrganization(
                session,
                { ...member, action: "grant", role: "platform-admin" },
                database,
            ),
        );
        failAudit = true;
        await assert.rejects(() =>
            changeOrganization(
                session,
                { ...member, action: "grant" },
                database,
            ),
        );
        failAudit = false;
        assert.equal(
            (
                await query(
                    "SELECT * FROM organization_memberships WHERE user_id=$1",
                    [secondId],
                )
            ).rows.length,
            0,
        );
        assert.equal(
            (
                await changeOrganization(
                    session,
                    { ...member, action: "grant" },
                    database,
                )
            ).changed,
            true,
        );
        assert.equal(
            (
                await changeOrganization(
                    session,
                    { ...member, action: "grant" },
                    database,
                )
            ).changed,
            false,
        );
        const buyer = {
            ...session,
            user: { ...session.user, id: secondId },
            roles: ["customer"],
        };
        assert.equal(
            (await businessAccount(buyer, orgId, database)).organization.name,
            "Fixture account",
        );
        await assert.rejects(
            () => managedOrganization(buyer, orgId, database),
            AccessDenied,
        );
        await assert.rejects(
            () =>
                changeOrganization(
                    session,
                    {
                        action: "revoke",
                        organizationId: orgId,
                        email: session.user.email,
                        role: "organization-admin",
                    },
                    database,
                ),
            OrganizationConflict,
        );
        await changeOrganization(
            session,
            { ...member, action: "grant", role: "organization-admin" },
            database,
        );
        await changeOrganization(
            session,
            {
                action: "revoke",
                organizationId: orgId,
                email: session.user.email,
                role: "organization-admin",
            },
            database,
        );
        await changeOrganization(
            session,
            { ...member, action: "revoke" },
            database,
        );
        await changeOrganization(
            session,
            { ...member, action: "revoke" },
            database,
        );
        const result = await managedOrganization(session, orgId, database);
        assert.equal(result.events.length, 5);
        assert.equal(result.members.length, 1);
        assert.deepEqual(result.members[0].roles, ["organization-admin"]);
        assert.ok(
            result.events.every(
                (event) => event.actor === "admin@example.invalid",
            ),
        );
        await query("UPDATE app_users SET disabled_at=now() WHERE id=$1", [
            actorId,
        ]);
        await assert.rejects(
            () =>
                changeOrganization(
                    session,
                    { ...member, action: "grant" },
                    database,
                ),
            AccessDenied,
        );
    } finally {
        await pg.close();
    }
});
