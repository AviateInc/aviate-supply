import { createHash } from "node:crypto";
import { open } from "node:fs/promises";
import { basename } from "node:path";
import readWorkbook, { type Row } from "read-excel-file/node";
import type { Pool } from "pg";
import { z } from "zod";

const columns = [
    "SEQ",
    "STAPLES PART NUMBER",
    "MFR PART NUMBER",
    "MFR PART NUMBER AKA",
    "MFR PART NUMBER AKA 2",
    "ABILITY ONE FLAG",
    "MFR NAME",
    "DESCRIPTION",
    "LONG DESCRIPTION",
    "EXTENDED DESCRIPTION",
    "UOM",
    "PACK PER QUANTITY",
    "FINAL UPC CODE",
    "UNSPC",
    "PRODUCT CLASS",
    "PRODUCT DEPARTMENT",
    "PRODUCT SUB-DEP'T",
    "IMAGE LINK",
    "COO",
    "COO 2",
    "COO 3",
    "COO 4",
    "COO 5",
    "POST CONSUMER REC CONTENT",
    "TOTAL RECYCLED",
    "RECYCLED CONTENT",
    "NSN ITEM",
    "NSN ITEM 13-DIGIT",
    "DROPSHIP FLAG",
    "PARTNER LIST PRICE",
    "PARTNER COST",
    "ACTION",
    "UOM CHANGE",
] as const;
type Action = "add" | "change" | "no_change" | "delete" | "no_price";
const actions = new Map<string, Action>([
    ["Add", "add"],
    ["Change", "change"],
    ["No Change", "no_change"],
    ["Delete", "delete"],
    ["No Price Available At This Time", "no_price"],
]);
type ExhibitRow = {
    source_row: number;
    sku: string;
    action: Action;
    order_uom: string;
    pack_quantity: number;
    unspsc: string;
    partner_list_price: string | null;
    partner_cost: string | null;
    duplicate_sku: boolean;
    source_fields: Partial<Record<(typeof columns)[number], string>>;
};

function effectiveDate(sheetName: string) {
    const months = [
        "Jan",
        "Feb",
        "Mar",
        "Apr",
        "May",
        "Jun",
        "Jul",
        "Aug",
        "Sep",
        "Oct",
        "Nov",
        "Dec",
    ];
    const match = /^Exhibit File for ([A-Za-z]{3}) (\d{1,2}), (\d{4})$/.exec(
        sheetName,
    );
    if (!match) throw new Error("Expected a dated Staples exhibit worksheet.");
    const month = months.indexOf(match[1]) + 1;
    const date = `${match[3]}-${String(month).padStart(2, "0")}-${match[2].padStart(2, "0")}`;
    if (!z.iso.date().safeParse(date).success)
        throw new Error("Invalid Staples exhibit effective date.");
    return date;
}

const getText = (value: Row<string>[number] | undefined) =>
    typeof value === "string" ? value.trim() : "";

export function normalizeStaplesExhibit(
    data: Row<string>[],
    sheetName: string,
) {
    const effectiveOn = effectiveDate(sheetName);
    const headerIndex = data.findIndex(
        (row) =>
            getText(row[0]).toUpperCase() === "SEQ" &&
            getText(row[1]).toUpperCase() === "STAPLES PART NUMBER",
    );
    const header = data[headerIndex] ?? [];
    if (
        !columns.every(
            (label, index) => getText(header[index]).toUpperCase() === label,
        ) ||
        header.slice(columns.length).some((cell) => cell !== null)
    )
        throw new Error("Unexpected Staples exhibit columns.");

    const rows: ExhibitRow[] = [];
    const skuCounts = new Map<string, number>();
    const actionCounts = {
        add: 0,
        change: 0,
        no_change: 0,
        delete: 0,
        no_price: 0,
    };
    for (const [index, row] of data.entries()) {
        if (
            index <= headerIndex ||
            row.every((cell) => cell === null || cell === "")
        )
            continue;
        const source_row = index + 1;
        if (
            row.slice(columns.length).some((cell) => cell !== null) ||
            row.some(
                (cell) =>
                    cell !== null &&
                    (typeof cell !== "string" || cell.includes("\0")),
            )
        )
            throw new Error(
                `Unsupported cell in Staples exhibit row ${source_row}.`,
            );
        const source_fields: ExhibitRow["source_fields"] = {};
        for (const [position, key] of columns.entries()) {
            const cell = row[position];
            if (typeof cell === "string" && cell !== "")
                source_fields[key] = cell;
        }
        const sku = getText(row[1]).toUpperCase();
        const order_uom = getText(row[10]).toUpperCase();
        const pack_quantity = Number(getText(row[11]));
        const unspsc = getText(row[13]);
        const actionLabel = getText(row[31]);
        const action = actions.get(actionLabel);
        if (
            !/^[A-Z0-9_.-]{1,100}$/.test(sku) ||
            !/^[A-Z0-9]{1,12}$/.test(order_uom) ||
            !Number.isInteger(pack_quantity) ||
            pack_quantity < 1 ||
            pack_quantity > 2_147_483_647 ||
            !/^\d{8}$/.test(unspsc) ||
            !action ||
            !getText(row[7])
        )
            throw new Error(
                `Invalid identity, description, unit, pack, classification, or action in Staples exhibit row ${source_row}.`,
            );

        const amount = (index: number) => {
            const value = getText(row[index]);
            if (!value) return null;
            // Keep the original decimal from XLSX without rounding it to storefront cents.
            if (
                !/^\d+(?:\.\d+)?(?:e[+-]?\d{1,2})?$/i.test(value) ||
                !Number.isFinite(Number(value))
            )
                throw new Error(
                    `Invalid amount in Staples exhibit row ${source_row}.`,
                );
            return value;
        };
        const partner_list_price = amount(29);
        const partner_cost = amount(30);
        // Amounts have dedicated private columns. The remaining source fields preserve supplier metadata.
        delete source_fields["PARTNER LIST PRICE"];
        delete source_fields["PARTNER COST"];
        rows.push({
            source_row,
            sku,
            action,
            order_uom,
            pack_quantity,
            unspsc,
            partner_list_price,
            partner_cost,
            duplicate_sku: false,
            source_fields,
        });
        skuCounts.set(sku, (skuCounts.get(sku) ?? 0) + 1);
        actionCounts[action]++;
    }
    if (!rows.length) throw new Error("No Staples exhibit product rows found.");
    let duplicateRows = 0;
    for (const row of rows) {
        row.duplicate_sku = skuCounts.get(row.sku)! > 1;
        if (row.duplicate_sku) duplicateRows++;
    }
    return {
        sheetName,
        effectiveOn,
        rows,
        summary: {
            rows: rows.length,
            uniqueSkus: skuCounts.size,
            duplicateSkus: [...skuCounts.values()].filter((count) => count > 1)
                .length,
            duplicateRows,
            actions: actionCounts,
        },
    };
}

export async function readStaplesExhibit(path: string) {
    const file = await open(path, "r");
    let bytes: Buffer;
    try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.size > 32 * 1024 * 1024)
            throw new Error("Expected a Staples XLSX workbook up to 32 MiB.");
        bytes = await file.readFile();
    } finally {
        await file.close();
    }
    const sheets = await readWorkbook(bytes, {
        parseNumber: (value) => value,
        trim: false,
    }).catch(() => {
        throw new Error("Unable to read the Staples XLSX workbook.");
    });
    const exhibits = sheets.filter(({ sheet }) =>
        sheet.startsWith("Exhibit File for "),
    );
    if (exhibits.length !== 1)
        throw new Error("Expected exactly one Staples exhibit worksheet.");
    const [exhibit] = exhibits;
    return {
        fileName: basename(path),
        sha256: createHash("sha256").update(bytes).digest("hex"),
        ...normalizeStaplesExhibit(exhibit.data, exhibit.sheet),
    };
}

export async function stageStaplesExhibit(
    workbook: Awaited<ReturnType<typeof readStaplesExhibit>>,
    database: Pick<Pool, "connect">,
) {
    const client = await database.connect();
    const { fileName, sha256, sheetName, effectiveOn, summary, rows } =
        workbook;
    try {
        await client.query("BEGIN");
        const {
            rows: [batch],
        } = await client.query<{ id: string }>(
            `INSERT INTO staples_catalog_private.import_batches(file_sha256,file_name,sheet_name,effective_on,summary)
             VALUES ($1,$2,$3,$4,$5) ON CONFLICT (file_sha256) DO NOTHING RETURNING id`,
            [sha256, fileName, sheetName, effectiveOn, summary],
        );
        if (!batch) {
            const {
                rows: [existing],
            } = await client.query<{ id: string; summary: typeof summary }>(
                "SELECT id,summary FROM staples_catalog_private.import_batches WHERE file_sha256=$1",
                [sha256],
            );
            await client.query("COMMIT");
            return {
                id: existing.id,
                summary: existing.summary,
                replayed: true,
            };
        }
        for (let offset = 0; offset < rows.length; offset += 500) {
            await client.query(
                `INSERT INTO staples_catalog_private.exhibit_rows
                    (batch_id,source_row,sku,action,order_uom,pack_quantity,unspsc,partner_list_price,partner_cost,duplicate_sku,source_fields)
                 SELECT $1,r.source_row,r.sku,r.action,r.order_uom,r.pack_quantity,r.unspsc,
                        r.partner_list_price,r.partner_cost,r.duplicate_sku,r.source_fields
                 FROM jsonb_to_recordset($2::jsonb) AS r(
                    source_row integer,sku text,action text,order_uom text,pack_quantity integer,
                    unspsc text,partner_list_price numeric,partner_cost numeric,duplicate_sku boolean,source_fields jsonb)`,
                [batch.id, JSON.stringify(rows.slice(offset, offset + 500))],
            );
        }
        await client.query("COMMIT");
        return { id: batch.id, summary, replayed: false };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}
