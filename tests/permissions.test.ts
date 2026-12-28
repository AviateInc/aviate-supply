import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { can, AccessDenied, requirePermission } from "../lib/auth/permissions";
import { businessAccount, organizationDirectory } from "../lib/organizations";
import { safeReturnTo } from "../lib/auth/settings";
import type { AccountSession, AuthDatabase } from "../lib/auth/session";

function account(roles: string[] = []): AccountSession {
    return {
        user: {
            id: "00000000-0000-0000-0000-000000000001",
            name: "Fixture",
            email: "fixture@example.invalid",
            emailVerified: true,
        },
        roles,
        organizations: [],
    };
}

test("staff permissions deny unknown roles and separate organization roles from staff access", () => {
    for (const roles of [
        [],
        ["buyer"],
        ["approver"],
        ["organization-admin"],
        ["customer"],
        ["__proto__"],
        ["constructor"],
        ["unknown"],
    ]) {
        const session = account(roles);
        session.organizations = [
            { id: "organization", name: "Fixture", role: "organization-admin" },
        ];

        assert.equal(can(session, "workspace:view"), false);
        assert.throws(
            () => requirePermission(session, "organizations:read"),
            AccessDenied,
        );
    }

    assert.equal(can(null, "workspace:view"), false);
    assert.equal(can(account(["catalog"]), "workspace:view"), true);
    assert.equal(can(account(["catalog"]), "organizations:read"), false);
    assert.equal(can(account(["finance"]), "orders:read"), false);
    assert.equal(can(account(["support"]), "organizations:read"), true);
    assert.equal(can(account(["support"]), "platform-status:read"), false);
    assert.equal(
        can(account(["platform-admin"]), "platform-status:read"),
        true,
    );
    assert.equal(can(account(["platform-admin"]), "finance:read"), true);
});

test("staff sign-in return paths are explicitly allowed while external and arbitrary paths are rejected", () => {
    for (const target of [
        "/admin",
        "/admin/organizations",
        "/admin/sandbox-orders",
        "/admin/staples-reconciliation",
        "/admin/platform-status",
    ])
        assert.equal(safeReturnTo(target), target);
    for (const target of [
        "//evil.invalid",
        "https://evil.invalid",
        "/admin/../api",
        "/admin?next=//evil.invalid",
        "/api/auth/logout",
    ])
        assert.equal(safeReturnTo(target), "/account");
});

test("organization queries enforce live membership, hide other tenants and restrict member identity details", async () => {
    const pg = new PGlite();
    const database = {
        query: async (text: string, values?: unknown[]) => {
            const result = await pg.query(text, values);
            return {
                rows: result.rows,
                rowCount: result.affectedRows ?? result.rows.length,
            };
        },
    } as unknown as AuthDatabase;

    try {
        for (const file of ["001-foundation.sql", "002-identity.sql"]) {
            await pg.exec(
                await readFile(
                    new URL("../db/" + file, import.meta.url),
                    "utf8",
                ),
            );
        }

        const user = account();
        await pg.query(
            "INSERT INTO app_users(id,issuer,subject,email,display_name,email_verified) VALUES ($1,'fixture','one','one@example.invalid','One',true)",
            [user.user.id],
        );
        const first = (
            await pg.query<{ id: string }>(
                "INSERT INTO organizations(name,kind) VALUES ('First','customer') RETURNING id",
            )
        ).rows[0].id;
        const other = (
            await pg.query<{ id: string }>(
                "INSERT INTO organizations(name,kind) VALUES ('Private other tenant','buyer') RETURNING id",
            )
        ).rows[0].id;
        await pg.query(
            "INSERT INTO organization_memberships(user_id,organization_id,role) VALUES ($1,$2,'buyer')",
            [user.user.id, first],
        );
        const buyer = await businessAccount(user, first, database);
        assert.equal(buyer.organization.name, "First");
        assert.deepEqual(buyer.members, []);

        // Even fabricated session memberships cannot authorize a different tenant.
        user.organizations = [
            { id: other, name: "Forged", role: "organization-admin" },
        ];

        await assert.rejects(
            () => businessAccount(user, other, database),
            AccessDenied,
        );
        await assert.rejects(
            () => businessAccount(account(["platform-admin"]), other, database),
            AccessDenied,
        );
        await assert.rejects(
            () => businessAccount(user, "' OR 1=1 --", database),
            AccessDenied,
        );
        await assert.rejects(
            () => organizationDirectory(user, 1, database),
            AccessDenied,
        );

        const directory = await organizationDirectory(
            account(["support"]),
            1,
            database,
        );

        assert.equal(directory.organizations.length, 2);
        assert.equal(
            directory.organizations.find((o) => o.id === first)?.members,
            1,
        );
        assert.ok(directory.organizations.every((o) => !("email" in o)));

        await pg.query(
            "INSERT INTO organization_memberships(user_id,organization_id,role) VALUES ($1,$2,'organization-admin')",
            [user.user.id, first],
        );
        const admin = await businessAccount(user, first, database);

        assert.equal(admin.members.length, 1);
        assert.equal(admin.members[0].email, "one@example.invalid");

        await pg.query(
            "DELETE FROM organization_memberships WHERE role='organization-admin'",
        );

        assert.deepEqual(
            (await businessAccount(user, first, database)).members,
            [],
        );

        await pg.query("UPDATE app_users SET disabled_at=now()");
        await assert.rejects(
            () => businessAccount(user, first, database),
            AccessDenied,
        );
        await pg.query("UPDATE app_users SET disabled_at=NULL");
        await pg.query("UPDATE app_users SET email_verified=false");
        await assert.rejects(
            () => businessAccount(user, first, database),
            AccessDenied,
        );
        await pg.query("UPDATE app_users SET email_verified=true");
        await pg.query("DELETE FROM organization_memberships");
        await assert.rejects(
            () => businessAccount(user, first, database),
            AccessDenied,
        );
    } finally {
        await pg.close();
    }
});
