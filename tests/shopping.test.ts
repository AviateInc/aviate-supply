import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { createTestPostgres } from "./support/postgres";
import { type AccountSession, type AuthDatabase } from "../lib/auth/session";
import { parseQuickOrder, addShoppingLines } from "../lib/quick-order";
import { cartProducts, queryLivePage } from "../lib/catalog";
import { readCatalogQuery } from "../lib/catalog-query";
import { demoProducts } from "../lib/products";
import { changeSavedCart, readSavedCart } from "../lib/saved-cart";
import { readShoppingList, ShoppingConflict } from "../lib/shopping-list";
import {
    changeShoppingQuote,
    readShoppingQuotes,
} from "../lib/shopping-quotes";

test("bulk entry validates rows and preserves an existing cart when a selection fails", () => {
    const product = { ...demoProducts[0], minimumOrder: 4, orderMultiple: 2 };
    assert.deepEqual(
        parseQuickOrder(
            '\uFEFFsku,quantity,supplier\r\n"DEMO-GR-001",4,Grainger\r\n',
        ),
        [{ code: product.sku, quantity: 4, supplier: "grainger", line: 2 }],
    );
    assert.throws(() => parseQuickOrder("DEMO-GR-001,0"), /Line 1/);
    assert.throws(() => parseQuickOrder("DEMO-GR-001,2,Other"), /Line 1/);
    assert.equal(
        parseQuickOrder('"Model, Series"	4	Staples')[0].code,
        "Model, Series",
    );
    assert.throws(
        () => addShoppingLines([], [{ product, quantity: 3 }]),
        /Minimum 4/,
    );
    assert.throws(
        () =>
            addShoppingLines(
                [],
                [
                    {
                        product: { ...product, availability: "out-of-stock" },
                        quantity: 4,
                    },
                ],
            ),
        /availability/,
    );
    const current = [{ id: product.id, quantity: 4 }];
    assert.deepEqual(addShoppingLines(current, [{ product, quantity: 2 }]), [
        { id: product.id, quantity: 6 },
    ]);
    assert.deepEqual(current, [{ id: product.id, quantity: 4 }]);
    assert.deepEqual(
        addShoppingLines(
            [],
            [
                { product, quantity: 2 },
                { product, quantity: 2 },
            ],
        ),
        current,
    );
});

test("scoped catalog, saved items and quote versions respect purchasing eligibility and ownership", async () => {
    const pg = createTestPostgres();
    const query = pg.query.bind(pg);
    const database = {
        query,
        connect: async () => ({ query, release() {} }),
    } as unknown as AuthDatabase;
    const buyer = randomUUID();
    const other = randomUUID();
    const organization = randomUUID();
    const session = (id: string): AccountSession => ({
        user: {
            id,
            name: "Fixture",
            email: "fixture@example.test",
            emailVerified: true,
        },
        roles: ["customer"],
        organizations: [],
    });
    const pricing = { userId: buyer, organizationId: organization };
    const before = process.env.CATALOG_MODE;
    process.env.CATALOG_MODE = "live";
    try {
        const root = new URL("../db/", import.meta.url);
        for (const file of (await readdir(root))
            .filter((f) => f.endsWith(".sql"))
            .sort())
            await pg.exec(await readFile(new URL(file, root), "utf8"));

        for (const id of [buyer, other])
            await query(
                "INSERT INTO app_users(id,issuer,subject,email,display_name,email_verified) VALUES ($1,'fixture',$2,'fixture@example.test','Fixture',true)",
                [id, id],
            );
        await query(
            "INSERT INTO organizations(id,name,kind) VALUES ($1,'Fixture organization','customer')",
            [organization],
        );
        await query(
            "INSERT INTO organization_memberships(organization_id,user_id,role) VALUES ($1,$2,'buyer')",
            [organization, buyer],
        );
        await query(`INSERT INTO products (id,sku,part_number,name,supplier,category,subcategory,brand,unit,uom,price_cents,active,
            availability, pack_size, minimum_order, order_multiple, shopping_details, contract_only)
            VALUES ('private','SKU-X','PART-M','Fixture','Grainger','Safety','Eye','Fixture brand','box','BX',1250,true,'in-stock',
            12,4,2,'{"specifications":{"Lens":"Clear"},"supplierCost":123,"documents":[{"name":"Bad","url":"http://example.test"}]}',true)`);
        await query(
            "INSERT INTO organization_product_prices(organization_id,product_id,unit_price_cents,price_updated_at) VALUES ($1,'private',900,now())",
            [organization],
        );
        const { filters } = readCatalogQuery({
            q: "part-m",
            brand: "Fixture brand",
            subcategory: "Eye",
            availability: "in-stock",
        });
        assert.equal(
            (await queryLivePage(filters, {}, database)).products.length,
            0,
        );
        assert.equal(
            (
                await queryLivePage(filters, {}, database, {
                    ...pricing,
                    userId: other,
                })
            ).products.length,
            0,
        );
        assert.equal(
            (
                await queryLivePage(
                    { ...filters, availability: "backorder" },
                    {},
                    database,
                    pricing,
                )
            ).products.length,
            0,
        );
        for (const sort of ["featured", "low", "high"] as const) {
            const {
                products: [product],
            } = await queryLivePage(
                { ...filters, sort },
                {},
                database,
                pricing,
            );
            assert.equal(product.price, 9);
            assert.equal(product.packSize, 12);
            assert.deepEqual(product.details?.specifications, {
                Lens: "Clear",
            });
            assert.ok(!JSON.stringify(product).includes("supplierCost"));
            assert.equal(product.details?.documents, undefined);
            assert.ok(product.priceUpdatedAt);
        }
        const products = await cartProducts(["private"], pricing, database);
        assert.deepEqual(await cartProducts(["private"], null, database), []);
        const cartUpdate = {
            action: "replace",
            ownerId: buyer,
            catalogMode: "live",
            revision: 0,
            items: [{ id: "private", quantity: 4 }],
        };
        await changeSavedCart(
            session(buyer),
            "live",
            cartUpdate,
            products,
            database,
        );
        const request = {
            action: "request" as const,
            id: randomUUID(),
            revision: 1,
            expectedSubtotalCents: 3600,
            note: "Sample request",
        };
        assert.equal(
            await changeShoppingQuote(
                session(buyer),
                pricing,
                request,
                database,
            ),
            request.id,
        );
        assert.equal(
            await changeShoppingQuote(
                session(buyer),
                pricing,
                request,
                database,
            ),
            request.id,
        );
        await assert.rejects(
            () =>
                changeShoppingQuote(
                    session(buyer),
                    pricing,
                    { ...request, note: "Changed" },
                    database,
                ),
            ShoppingConflict,
        );

        const revised = {
            ...request,
            id: randomUUID(),
            previousId: request.id,
        };
        await changeShoppingQuote(session(buyer), pricing, revised, database);
        assert.deepEqual(
            (await readShoppingQuotes(session(buyer), database)).map(
                ({ version, superseded }) => [version, superseded],
            ),
            [
                [2, false],
                [1, true],
            ],
        );
        assert.deepEqual(
            await readShoppingQuotes(session(other), database),
            [],
        );
        const convert = { action: "convert" as const, id: revised.id };
        await assert.rejects(
            () =>
                changeShoppingQuote(
                    session(buyer),
                    pricing,
                    { ...convert, id: request.id },
                    database,
                ),
            ShoppingConflict,
        );
        await assert.rejects(
            () => changeShoppingQuote(session(other), null, convert, database),
            ShoppingConflict,
        );

        await changeSavedCart(
            session(buyer),
            "live",
            { ...cartUpdate, revision: 1, items: [], saveForLater: "private" },
            [],
            database,
        );
        assert.deepEqual(
            (await readSavedCart(session(buyer), "live", database)).items,
            [],
        );
        assert.equal(
            (await readShoppingList(session(buyer), pricing, database))[0]
                .quantity,
            4,
        );
        assert.deepEqual(
            await readShoppingList(session(other), null, database),
            [],
        );
        await changeShoppingQuote(session(buyer), pricing, convert, database);
        assert.deepEqual(
            (await readSavedCart(session(buyer), "live", database)).items,
            cartUpdate.items,
        );

        await query(
            "UPDATE organization_product_prices SET unit_price_cents=950 WHERE organization_id=$1",
            [organization],
        );
        await assert.rejects(
            () =>
                changeShoppingQuote(session(buyer), pricing, convert, database),
            /Price or availability changed/,
        );
        await query(
            "UPDATE account_shopping_quotes SET expires_at=now() - interval '1 second' WHERE id=$1",
            [revised.id],
        );
        await assert.rejects(
            () =>
                changeShoppingQuote(session(buyer), pricing, convert, database),
            /unexpired quote/,
        );
        await query(
            "DELETE FROM organization_memberships WHERE organization_id=$1",
            [organization],
        );
        assert.deepEqual(
            await readShoppingQuotes(session(buyer), database),
            [],
        );
        assert.deepEqual(
            await cartProducts(["private"], pricing, database),
            [],
        );
    } finally {
        if (before === undefined) delete process.env.CATALOG_MODE;
        else process.env.CATALOG_MODE = before;
        await pg.close();
    }
});
