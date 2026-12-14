import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { createTestPostgres } from "./support/postgres";
import {
    readSavedCart,
    changeSavedCart,
    CartConflict,
} from "../lib/saved-cart";
import { AccessDenied } from "../lib/auth/permissions";
import { demoProducts } from "../lib/products";
import type { AuthDatabase, AccountSession } from "../lib/auth/session";

test("account carts isolate owners/modes, reject stale revisions and preserve unavailable lines", async () => {
    const pg = createTestPostgres();
    let failReceipt = false;
    const query = async (text: string, values?: unknown[]) => {
        if (failReceipt && text.startsWith("INSERT INTO account_cart_merges"))
            throw Error("Injected merge receipt outage");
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
        roles: ["customer"],
        organizations: [],
    });
    const actor = session(owner);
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
        assert.deepEqual(
            (await readSavedCart(actor, "demo", database)).items,
            [],
        );
        assert.equal(
            (await query("SELECT * FROM account_carts")).rows.length,
            0,
        );
        const replace = {
            action: "replace",
            ownerId: owner,
            catalogMode: "demo",
            revision: 0,
            items: [{ id: "safety-glasses", quantity: 2 }],
        };
        await assert.rejects(
            () =>
                changeSavedCart(null, "demo", replace, demoProducts, database),
            AccessDenied,
        );
        await assert.rejects(
            () =>
                changeSavedCart(
                    session(other),
                    "demo",
                    replace,
                    demoProducts,
                    database,
                ),
            AccessDenied,
        );
        await assert.rejects(
            () =>
                changeSavedCart(actor, "live", replace, demoProducts, database),
            CartConflict,
        );
        let cart = await changeSavedCart(
            actor,
            "demo",
            replace,
            demoProducts,
            database,
        );
        assert.equal(cart.revision, 1);
        assert.equal(cart.items[0].quantity, 2);
        assert.deepEqual(
            (await readSavedCart(session(other), "demo", database)).items,
            [],
        );
        assert.deepEqual(
            (await readSavedCart(actor, "live", database)).items,
            [],
        );
        await assert.rejects(
            () =>
                changeSavedCart(actor, "demo", replace, demoProducts, database),
            CartConflict,
        );
        await assert.rejects(() =>
            changeSavedCart(
                actor,
                "demo",
                {
                    ...replace,
                    revision: 1,
                    items: [{ id: "safety-glasses", quantity: 2, price: 0 }],
                },
                demoProducts,
                database,
            ),
        );
        await assert.rejects(
            () =>
                changeSavedCart(
                    actor,
                    "demo",
                    {
                        ...replace,
                        revision: 1,
                        items: [{ id: "unknown", quantity: 1 }],
                    },
                    demoProducts,
                    database,
                ),
            CartConflict,
        );
        await assert.rejects(
            () =>
                changeSavedCart(
                    actor,
                    "demo",
                    {
                        ...replace,
                        revision: 1,
                        items: [{ id: "safety-glasses", quantity: 3 }],
                    },
                    [],
                    database,
                ),
            CartConflict,
        );
        cart = await changeSavedCart(
            actor,
            "demo",
            {
                ...replace,
                revision: 1,
                items: [{ id: "safety-glasses", quantity: 1 }],
            },
            [],
            database,
        );
        assert.equal(cart.items[0].quantity, 1);
        cart = await changeSavedCart(
            actor,
            "demo",
            { ...replace, revision: cart.revision, items: [] },
            [],
            database,
        );
        assert.deepEqual(cart.items, []);
        const merge = {
            action: "merge",
            ownerId: owner,
            catalogMode: "demo",
            mergeId: randomUUID(),
            items: [{ id: "safety-glasses", quantity: 5 }],
        };
        failReceipt = true;
        await assert.rejects(() =>
            changeSavedCart(actor, "demo", merge, demoProducts, database),
        );
        failReceipt = false;
        assert.deepEqual(
            (await readSavedCart(actor, "demo", database)).items,
            [],
        );
        cart = await changeSavedCart(
            actor,
            "demo",
            merge,
            demoProducts,
            database,
        );
        assert.equal(cart.items[0].quantity, 5);
        const revision = cart.revision;
        cart = await changeSavedCart(
            actor,
            "demo",
            merge,
            demoProducts,
            database,
        );
        assert.equal(cart.revision, revision);
        await assert.rejects(
            () =>
                changeSavedCart(
                    actor,
                    "demo",
                    {
                        ...merge,
                        items: [{ id: "safety-glasses", quantity: 6 }],
                    },
                    demoProducts,
                    database,
                ),
            CartConflict,
        );
        cart = await changeSavedCart(
            actor,
            "demo",
            { ...replace, revision, items: [] },
            demoProducts,
            database,
        );
        cart = await changeSavedCart(
            actor,
            "demo",
            merge,
            demoProducts,
            database,
        );
        assert.deepEqual(
            cart.items,
            [],
            "A replay cannot restore later-removed items",
        );
        cart = await changeSavedCart(
            actor,
            "demo",
            {
                ...merge,
                mergeId: randomUUID(),
                items: [{ id: "safety-glasses", quantity: 2 }],
            },
            demoProducts,
            database,
        );
        cart = await changeSavedCart(
            actor,
            "demo",
            {
                ...merge,
                mergeId: randomUUID(),
                items: [{ id: "safety-glasses", quantity: 4 }],
            },
            demoProducts,
            database,
        );
        assert.equal(
            cart.items[0].quantity,
            4,
            "Matching guest/account items use the higher quantity, not the sum",
        );
        await query("UPDATE app_users SET disabled_at=now() WHERE id=$1", [
            owner,
        ]);
        await assert.rejects(
            () => readSavedCart(actor, "demo", database),
            AccessDenied,
        );
        await assert.rejects(
            () => changeSavedCart(actor, "demo", merge, demoProducts, database),
            AccessDenied,
        );
    } finally {
        await pg.close();
    }
});
test("saved cart rejects over-limit quantities and duplicate lines before opening a database", async () => {
    const ownerId = randomUUID();
    const actor: AccountSession = {
        user: {
            id: ownerId,
            name: "Fixture",
            email: "fixture@example.invalid",
            emailVerified: true,
        },
        roles: [],
        organizations: [],
    };
    for (const items of [
        [{ id: "x", quantity: 0 }],
        [{ id: "x", quantity: 1000 }],
        [{ id: "x", quantity: 1.5 }],
        [
            { id: "x", quantity: 1 },
            { id: "x", quantity: 1 },
        ],
        Array.from({ length: 101 }, (_, i) => ({ id: String(i), quantity: 1 })),
    ])
        await assert.rejects(() =>
            changeSavedCart(
                actor,
                "demo",
                {
                    action: "replace",
                    ownerId,
                    catalogMode: "demo",
                    revision: 0,
                    items,
                },
                [],
            ),
        );
});
