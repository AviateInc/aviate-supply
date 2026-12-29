import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import type { Pool } from "pg";
import type { AccountSession, AuthDatabase } from "../lib/auth/session";
import {
    readStaplesCatalogPreview,
    staplesPreviewImage,
} from "../lib/staples-catalog-preview";
import {
    normalizeStaplesExhibit,
    stageStaplesExhibit,
} from "../scripts/lib/staples-catalog";
import { createTestPostgres } from "./support/postgres";

const sheet = "Exhibit File for Jan 29, 2027";
const header = [
    "Seq",
    "Staples Part Number",
    "MFR PART NUMBER",
    "MFR PART NUMBER AKA ",
    "MFR PART NUMBER AKA 2",
    "Ability One Flag",
    "MFR NAME",
    "DESCRIPTION",
    "LONG DESCRIPTION",
    "EXTENDED DESCRIPTION",
    "UOM",
    "Pack per Quantity",
    "Final UPC CODE",
    "UNSPC",
    "PRODUCT CLASS",
    "PRODUCT DEPARTMENT",
    "PRODUCT SUB-DEP'T",
    "Image Link",
    "COO",
    "COO 2",
    "COO 3",
    "COO 4",
    "COO 5",
    "Post Consumer Rec Content",
    "Total Recycled",
    "Recycled Content",
    "NSN Item",
    "NSN Item 13-digit",
    "Dropship Flag",
    "PARTNER LIST PRICE",
    "PARTNER COST",
    "Action",
    "UOM Change",
];

function fixtureRow(sku: string, action: string, uom = " EA ") {
    const row = Array<string | null>(header.length).fill(null);
    row[0] = "1";
    row[1] = sku;
    row[2] = "00042";
    row[7] = "Sample pencil";
    row[10] = uom;
    row[11] = "12";
    row[12] = "00001234000123";
    row[13] = "44121706";
    row[29] = "12.345";
    row[30] = "2.010000000000001";
    row[31] = action;
    return row;
}

test("Staples exhibit normalization preserves identifiers and prices and flags ambiguous SKUs", () => {
    const book = normalizeStaplesExhibit(
        [
            ["Ignore this preamble as product data"],
            header,
            fixtureRow("0001", "Change"),
            fixtureRow("0001", "Change", "CT"),
            fixtureRow("0002", "Delete"),
            fixtureRow("0003", "No Price Available At This Time"),
        ],
        sheet,
    );
    assert.equal(book.effectiveOn, "2027-01-29");
    assert.deepEqual(book.summary, {
        rows: 4,
        uniqueSkus: 3,
        duplicateSkus: 1,
        duplicateRows: 2,
        actions: { add: 0, change: 2, no_change: 0, delete: 1, no_price: 1 },
    });
    assert.equal(book.rows[0].source_row, 3);
    assert.equal(book.rows[0].sku, "0001");
    assert.equal(book.rows[0].order_uom, "EA");
    assert.equal(
        book.rows[0].source_fields["FINAL UPC CODE"],
        "00001234000123",
    );
    assert.equal(book.rows[0].source_fields["MFR PART NUMBER"], "00042");
    assert.equal(book.rows[0].partner_list_price, "12.345");
    assert.equal(book.rows[0].partner_cost, "2.010000000000001");
    assert.equal(book.rows[0].source_fields["PARTNER COST"], undefined);
    assert.deepEqual(
        book.rows.map((row) => row.duplicate_sku),
        [true, true, false, false],
    );
    assert.throws(
        () =>
            normalizeStaplesExhibit(
                [header, fixtureRow("0001", "Unknown")],
                sheet,
            ),
        /row 2/,
    );
    assert.throws(
        () => normalizeStaplesExhibit([header.slice(0, -1)], sheet),
        /columns/,
    );
    assert.throws(
        () =>
            normalizeStaplesExhibit([header], "Exhibit File for Feb 30, 2027"),
        /effective date/,
    );
});

test("Staples staging is atomic, preserves exact decimals, and replays a file without duplicating its rows", async () => {
    const pg = createTestPostgres();
    const database = {
        connect: async () => ({ query: pg.query.bind(pg), release() {} }),
    } as unknown as Pick<Pool, "connect">;
    try {
        await pg.exec(
            await readFile(
                new URL(
                    "../db/028-staples-catalog-staging.sql",
                    import.meta.url,
                ),
                "utf8",
            ),
        );
        const fixture = {
            fileName: "fixture.xlsx",
            sha256: "1".repeat(64),
            ...normalizeStaplesExhibit(
                [header, fixtureRow("0002", "Delete")],
                sheet,
            ),
        };
        await assert.rejects(() =>
            stageStaplesExhibit(
                { ...fixture, rows: [...fixture.rows, ...fixture.rows] },
                database,
            ),
        );
        assert.equal(
            (
                await pg.query(
                    "SELECT id FROM staples_catalog_private.import_batches",
                )
            ).rows.length,
            0,
        );
        const staged = await stageStaplesExhibit(fixture, database);
        assert.equal(staged.replayed, false);
        assert.deepEqual(await stageStaplesExhibit(fixture, database), {
            ...staged,
            replayed: true,
        });
        assert.deepEqual(
            (
                await pg.query(
                    `SELECT sku,action,partner_list_price::text AS list,partner_cost::text AS cost
             FROM staples_catalog_private.exhibit_rows`,
                )
            ).rows,
            [
                {
                    sku: "0002",
                    action: "delete",
                    list: "12.345",
                    cost: "2.010000000000001",
                },
            ],
        );
    } finally {
        await pg.close();
    }
});

test("the Staples preview shows images and partner cost to catalog staff and hides deleted rows", async () => {
    const pg = createTestPostgres();
    const query = pg.query.bind(pg);
    const database = {
        query,
        connect: async () => ({ query, release() {} }),
    } as unknown as AuthDatabase;
    const image =
        "https://ac-order.staplesadvantage.com/is/image/Staples/fixture?jpg";
    const product = fixtureRow("0001", "Add");
    product[17] = image;
    product[30] = "8.4499999999999993";
    const hidden = fixtureRow("0002", "Delete");
    const unpriced = fixtureRow("0003", "No Price Available At This Time");
    const paged = Array.from({ length: 25 }, (_, index) =>
        fixtureRow(`PAGED-${index + 1}`, "Add"),
    );
    assert.equal(
        staplesPreviewImage("https://content.etilize.com/225/fixture.jpg"),
        "https://content.etilize.com/225/fixture.jpg",
    );
    for (const url of [
        "http://ac-order.staplesadvantage.com/is/image/Staples/a",
        "https://ac-order.staplesadvantage.com.example.test/is/image/Staples/a",
        "https://user:secret@ac-order.staplesadvantage.com/is/image/Staples/a",
        "https://ac-order.staplesadvantage.com/portal",
        "javascript:alert(1)",
    ])
        assert.equal(staplesPreviewImage(url), null);
    try {
        for (const file of [
            "001-foundation.sql",
            "002-identity.sql",
            "028-staples-catalog-staging.sql",
        ])
            await pg.exec(
                await readFile(
                    new URL(`../db/${file}`, import.meta.url),
                    "utf8",
                ),
            );
        const {
            rows: [user],
        } = await query<{ id: string }>(
            "INSERT INTO app_users(issuer,subject,email,display_name,email_verified) VALUES ('fixture','catalog','fixture@example.invalid','Fixture',true) RETURNING id",
        );
        const staff: AccountSession = {
            user: {
                id: user.id,
                email: "fixture@example.invalid",
                emailVerified: true,
                name: "Fixture",
            },
            roles: ["catalog"],
            organizations: [],
        };
        await stageStaplesExhibit(
            {
                fileName: "fixture.xlsx",
                sha256: "2".repeat(64),
                ...normalizeStaplesExhibit(
                    [
                        header,
                        product,
                        hidden,
                        unpriced,
                        ...paged,
                        fixtureRow("PAGED-26", "Delete"),
                    ],
                    sheet,
                ),
            },
            database,
        );
        await assert.rejects(
            () =>
                readStaplesCatalogPreview(
                    { ...staff, roles: ["customer"] },
                    {},
                    database,
                ),
            /Access denied/,
        );
        const preview = await readStaplesCatalogPreview(
            staff,
            { search: "0001" },
            database,
        );
        assert.deepEqual(preview.products, [
            {
                sourceRow: 2,
                sku: "0001",
                name: "Sample pencil",
                brand: null,
                orderUnit: "EA",
                packQuantity: 12,
                duplicate: false,
                image,
                partnerCost: "8.45",
            },
        ]);
        assert.deepEqual(
            (
                await readStaplesCatalogPreview(
                    staff,
                    { search: "0002" },
                    database,
                )
            ).products,
            [],
        );
        const unavailable = await readStaplesCatalogPreview(
            staff,
            { search: "0003" },
            database,
        );
        assert.equal(unavailable.products[0].partnerCost, null);
        const firstPage = await readStaplesCatalogPreview(
            staff,
            { search: "paged-", page: "bogus" },
            database,
        );
        assert.equal(firstPage.pageCount, 2);
        assert.equal(firstPage.page, 1);
        assert.equal(firstPage.products.length, 24);
        const lastPage = await readStaplesCatalogPreview(
            staff,
            { search: "paged-", page: "99999" },
            database,
        );
        assert.equal(lastPage.pageCount, 2);
        assert.equal(lastPage.page, 2);
        assert.deepEqual(
            lastPage.products.map(({ sku }) => sku),
            ["PAGED-25"],
        );
        await query("UPDATE app_users SET disabled_at=now() WHERE id=$1", [
            user.id,
        ]);
        await assert.rejects(
            () => readStaplesCatalogPreview(staff, {}, database),
            /Access denied/,
        );
    } finally {
        await pg.close();
    }
});
