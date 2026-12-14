import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { createTestPostgres } from "./support/postgres";
import { addressFields } from "../lib/address-fields";
import {
    changeAddress,
    listAddresses,
    AddressConflict,
    AddressNotFound,
} from "../lib/addresses";
import { AccessDenied } from "../lib/auth/permissions";
import { safeReturnTo } from "../lib/auth/settings";
import type { AccountSession, AuthDatabase } from "../lib/auth/session";
const fields = {
    label: "Home",
    recipient: "Test Recipient",
    company: "",
    line1: "123 Example Way",
    line2: "",
    city: "Example City",
    region: "WA",
    postalCode: "98101",
    country: "US",
    phone: "",
    instructions: "Deliver to reception",
    defaultShipping: true,
    defaultBilling: true,
};

test("address validation enforces supported formats and permits only the safe address return path", () => {
    assert.equal(
        addressFields.parse({ ...fields, line1: " 123 Example Way " }).line1,
        "123 Example Way",
    );
    for (const override of [
        { postalCode: "123" },
        { postalCode: "ABCDE" },
        { region: "XX" },
        { country: "CA" },
        { recipient: "" },
        { line1: "one\ntwo" },
        { phone: "bad phone" },
        { phone: "-------" },
        { instructions: "x".repeat(501) },
        { defaultShipping: "true" },
    ])
        assert.equal(
            addressFields.safeParse({ ...fields, ...override }).success,
            false,
        );
    assert.equal(
        addressFields.safeParse({ ...fields, postalCode: "98101-1234" })
            .success,
        true,
    );
    assert.equal(safeReturnTo("/account/addresses"), "/account/addresses");
    assert.equal(
        safeReturnTo("/account/addresses?next=//other.invalid"),
        "/account",
    );
});
test("addresses isolate owners, serialize defaults, reject stale edits and roll back when metadata auditing fails", async () => {
    const pg = createTestPostgres();
    let failAudit = false;
    const query = async (text: string, values?: unknown[]) => {
        if (failAudit && text.startsWith("INSERT INTO account_address_events"))
            throw Error("Injected audit outage");
        const r = await pg.query(text, values);
        return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length };
    };
    const database = {
        query,
        connect: async () => ({ query, release() {} }),
    } as unknown as AuthDatabase;
    const owner = randomUUID(),
        other = randomUUID();
    const session = (id: string): AccountSession => ({
        user: {
            id,
            name: "Fixture",
            email: "fixture@example.invalid",
            emailVerified: true,
        },
        roles: ["platform-admin"],
        organizations: [],
    });
    const actor = session(owner),
        outsider = session(other);
    try {
        for (const f of (await readdir(new URL("../db/", import.meta.url)))
            .filter((f) => f.endsWith(".sql"))
            .sort())
            await pg.exec(
                await readFile(new URL("../db/" + f, import.meta.url), "utf8"),
            );
        for (const id of [owner, other])
            await query(
                "INSERT INTO app_users(id,issuer,subject,email,display_name,email_verified) VALUES ($1,'fixture',$2,'fixture@example.invalid','Fixture',true)",
                [id, id],
            );
        const create = {
            action: "create",
            ownerId: owner,
            id: randomUUID(),
            address: fields,
        };
        await assert.rejects(() => listAddresses(null, database), AccessDenied);
        await assert.rejects(
            () => changeAddress(outsider, create, database),
            AccessDenied,
        );
        await changeAddress(actor, create, database);
        await changeAddress(actor, create, database);
        assert.equal(
            (await listAddresses(actor, database)).addresses.length,
            1,
        );
        assert.deepEqual(
            (await listAddresses(outsider, database)).addresses,
            [],
        );
        failAudit = true;
        await assert.rejects(() =>
            changeAddress(actor, { ...create, id: randomUUID() }, database),
        );
        failAudit = false;
        let first = (await listAddresses(actor, database)).addresses[0];
        assert.equal(first.defaultShipping, true);
        assert.equal(first.defaultBilling, true);
        assert.equal(first.revision, 1);
        const secondId = randomUUID();
        await changeAddress(
            actor,
            {
                ...create,
                id: secondId,
                address: { ...fields, label: "Office", defaultBilling: false },
            },
            database,
        );
        let result = (await listAddresses(actor, database)).addresses;
        first = result.find((a) => a.id === create.id)!;
        assert.equal(first.defaultShipping, false);
        assert.equal(first.defaultBilling, true);
        assert.equal(first.revision, 2);
        await changeAddress(actor, create, database);
        assert.equal(
            (await listAddresses(actor, database)).addresses.find(
                (a) => a.id === create.id,
            )!.defaultShipping,
            false,
            "Create replay does not restore later-changed defaults",
        );
        await assert.rejects(
            () =>
                changeAddress(
                    actor,
                    { ...create, action: "update", revision: 1 },
                    database,
                ),
            AddressConflict,
        );
        const update = {
            ...create,
            action: "update",
            revision: 2,
            address: {
                ...fields,
                city: "Updated City",
                defaultShipping: false,
            },
        };
        await changeAddress(actor, update, database);
        await assert.rejects(
            () => changeAddress(actor, update, database),
            AddressConflict,
        );
        for (const action of ["update", "delete"])
            await assert.rejects(
                () =>
                    changeAddress(
                        outsider,
                        {
                            action,
                            ownerId: other,
                            id: create.id,
                            revision: 3,
                            ...(action === "update" ? { address: fields } : {}),
                        },
                        database,
                    ),
                AddressNotFound,
            );
        await changeAddress(
            actor,
            { action: "delete", ownerId: owner, id: secondId, revision: 1 },
            database,
        );
        result = (await listAddresses(actor, database)).addresses;
        assert.equal(result.length, 1);
        assert.ok(result.every((a) => !a.defaultShipping));
        await assert.rejects(
            () =>
                changeAddress(
                    actor,
                    {
                        ...create,
                        id: secondId,
                        address: {
                            ...fields,
                            label: "Office",
                            defaultBilling: false,
                        },
                    },
                    database,
                ),
            AddressConflict,
        );
        const events = await query(
            "SELECT * FROM account_address_events WHERE user_id=$1",
            [owner],
        );
        assert.equal(events.rows.length, 5);
        assert.ok(
            events.rows.every(
                (event) =>
                    !("line1" in (event as object)) &&
                    !("recipient" in (event as object)),
            ),
        );
        await assert.rejects(
            () =>
                changeAddress(
                    actor,
                    {
                        ...create,
                        address: { ...fields, label: "Changed retry" },
                    },
                    database,
                ),
            AddressConflict,
        );
        // The cap is per owner and enforced through the same transaction boundary.
        for (let i = 0; i < 49; i++)
            await changeAddress(
                actor,
                {
                    ...create,
                    id: randomUUID(),
                    address: {
                        ...fields,
                        label: "Saved " + i,
                        defaultShipping: false,
                        defaultBilling: false,
                    },
                },
                database,
            );
        await assert.rejects(
            () =>
                changeAddress(actor, { ...create, id: randomUUID() }, database),
            AddressConflict,
        );
        assert.equal(
            (await listAddresses(actor, database)).addresses.length,
            50,
        );
        await query("UPDATE app_users SET disabled_at=now() WHERE id=$1", [
            owner,
        ]);
        await assert.rejects(
            () => listAddresses(actor, database),
            AccessDenied,
        );
        await assert.rejects(
            () => changeAddress(actor, create, database),
            AccessDenied,
        );
    } finally {
        await pg.close();
    }
});
