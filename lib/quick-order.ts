import { cartLinesSchema, type CartLine } from "./cart-lines";
import {
    canPurchase,
    quantityAllowed,
    quantityRule,
    type Product,
} from "./products";

function csvFields(line: string, number: number) {
    const cell = line.replace(/"(?:[^"]|"")*"/g, "").includes("\t")
        ? / *(?:"((?:[^"]|"")*)" *|([^"\t]*))(?=\t|$)/y
        : / *(?:"((?:[^"]|"")*)" *|([^",]*))(?=,|$)/y;
    const fields: string[] = [];
    let offset = 0;
    do {
        cell.lastIndex = offset;
        const match = cell.exec(line);
        if (!match)
            throw new Error(`Line ${number}: check the quotes and separators.`);
        fields.push(match[1]?.replaceAll('""', '"') ?? match[2].trim());
        offset = cell.lastIndex + 1;
    } while (offset <= line.length);
    return fields;
}

export function parseQuickOrder(text: string) {
    const rows = text
        .replace(/^\uFEFF/, "")
        .split(/\r?\n/)
        .flatMap((line, i) => {
            if (!line.trim()) return [];
            const number = i + 1;
            return [{ fields: csvFields(line, number), line: number }];
        });
    if (
        ["sku", "part number"].includes(rows[0]?.fields[0]?.toLowerCase()) &&
        rows[0]?.fields[1]?.toLowerCase() === "quantity"
    )
        rows.shift();
    if (!rows.length || rows.length > 100)
        throw new Error("Enter between 1 and 100 item rows.");
    return rows.map(
        ({ fields: [code, quantity, supplier, ...extra], line }) => {
            if (
                !code ||
                code.length > 100 ||
                code.includes("\0") ||
                !/^\d{1,3}$/.test(quantity ?? "") ||
                Number(quantity) < 1 ||
                extra.length ||
                (supplier && !/^(grainger|staples)$/i.test(supplier))
            )
                throw new Error(
                    `Line ${line}: use SKU or part number, quantity from 1 to 999, and optional Grainger or Staples.`,
                );
            return {
                code,
                quantity: Number(quantity),
                supplier: supplier?.toLowerCase(),
                line,
            };
        },
    );
}

export function addShoppingLines(
    cart: CartLine[],
    picks: { product: Product; quantity: number }[],
) {
    const proposed = new Map(cart.map(({ id, quantity }) => [id, quantity]));
    const products = new Set(picks.map(({ product }) => product));
    for (const { product, quantity } of picks)
        proposed.set(product.id, (proposed.get(product.id) ?? 0) + quantity);
    for (const product of products) {
        if (
            !canPurchase(product) ||
            !quantityAllowed(product, proposed.get(product.id)!)
        )
            throw new Error(
                `Check availability and quantity for ${product.name}. ${quantityRule(product)}`,
            );
    }
    const result = cartLinesSchema.safeParse(
        [...proposed].map(([id, quantity]) => ({ id, quantity })),
    );
    if (!result.success)
        throw new Error("Your cart can contain up to 100 distinct products.");
    return result.data;
}
