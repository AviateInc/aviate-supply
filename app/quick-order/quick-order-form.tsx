"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import type { Product } from "@/lib/products";
import { canPurchase, money, quantityRule } from "@/lib/products";
import { pricingHref } from "@/lib/catalog-query";
import { addShoppingLines, parseQuickOrder } from "@/lib/quick-order";
import useShoppingCart from "../use-shopping-cart";
import { viewCartHref } from "../shopping-actions";

type ReviewedRow = ReturnType<typeof parseQuickOrder>[number] & {
    matches: Product[];
};

export default function QuickOrderForm({
    organization,
}: {
    organization?: string;
}) {
    const cart = useShoppingCart(organization);
    const [text, setText] = useState("");
    const [code, setCode] = useState("");
    const [quantity, setQuantity] = useState("1");
    const [rows, setRows] = useState<ReviewedRow[]>([]);
    const [selected, setSelected] = useState<Record<number, string>>({});
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState("");
    const [error, setError] = useState("");
    const review = useRef<HTMLElement>(null);
    const version = useRef(0);
    const scope = organization ?? "public";

    function resetReview() {
        version.current++;
        setRows([]);
        setMessage("");
        setError("");
    }

    async function lookup(input: string) {
        resetReview();
        const request = version.current;
        setBusy(true);
        try {
            const entries = parseQuickOrder(input);
            const response = await fetch(
                pricingHref("/api/catalog/codes", scope),
                {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify(entries.map(({ code }) => code)),
                },
            );
            const payload = await response.json();
            if (!response.ok) throw Error(payload.error);
            if (request !== version.current) return;
            const products = payload.products as Product[];
            const results = entries.map((row) => ({
                ...row,
                matches: products.filter(
                    (p) =>
                        (!row.supplier ||
                            row.supplier === p.supplier.toLowerCase()) &&
                        [
                            p.sku.toLowerCase(),
                            p.partNumber?.toLowerCase(),
                        ].includes(row.code.toLowerCase()),
                ),
            }));
            setRows(results);
            setSelected(
                Object.fromEntries(
                    results.flatMap((row) =>
                        row.matches.length === 1 && canPurchase(row.matches[0])
                            ? [[row.line, row.matches[0].id]]
                            : [],
                    ),
                ),
            );
            requestAnimationFrame(() => review.current?.focus());
        } catch (problem) {
            if (request === version.current)
                setError(
                    problem instanceof Error
                        ? problem.message
                        : "Unable to review these items.",
                );
        } finally {
            setBusy(false);
        }
    }

    async function add() {
        setError("");
        try {
            const picks = rows.flatMap((row) => {
                const product = row.matches.find(
                    ({ id }) => id === selected[row.line],
                );
                return product ? [{ product, quantity: row.quantity }] : [];
            });
            if (await cart.setCart(addShoppingLines(cart.cart, picks))) {
                setRows([]);
                setMessage(
                    `Added ${picks.length} reviewed ${picks.length === 1 ? "row" : "rows"} to your cart.`,
                );
            }
        } catch (problem) {
            setError(
                problem instanceof Error
                    ? problem.message
                    : "Unable to update the cart.",
            );
        }
    }

    return (
        <>
            <form
                className="shopping-links shopping-form"
                onSubmit={(event) => {
                    event.preventDefault();
                    void lookup(`"${code.replaceAll('"', '""')}",${quantity}`);
                }}
            >
                <label>
                    SKU or part number{" "}
                    <input
                        required
                        maxLength={100}
                        value={code}
                        onChange={(event) => {
                            resetReview();
                            setCode(event.target.value);
                        }}
                    />
                </label>
                <label>
                    Quantity{" "}
                    <input
                        required
                        type="number"
                        min={1}
                        max={999}
                        value={quantity}
                        onChange={(event) => {
                            resetReview();
                            setQuantity(event.target.value);
                        }}
                    />
                </label>
                <button className="button gold" disabled={busy}>
                    Find item
                </button>
            </form>
            <form
                className="shopping-form"
                onSubmit={(event) => {
                    event.preventDefault();
                    void lookup(text);
                }}
            >
                <label>
                    Upload a CSV or TSV file{" "}
                    <input
                        type="file"
                        accept=".csv,.tsv,text/csv,text/tab-separated-values"
                        onChange={async (event) => {
                            const file = event.target.files?.[0];
                            if (!file) return;
                            resetReview();
                            const readVersion = version.current;
                            try {
                                if (file.size > 32_000)
                                    throw Error(
                                        "Choose a file smaller than 32 KB.",
                                    );
                                const content = await file.text();
                                if (readVersion === version.current)
                                    setText(content);
                            } catch (problem) {
                                if (readVersion === version.current)
                                    setError(
                                        problem instanceof Error
                                            ? problem.message
                                            : "Unable to read this file.",
                                    );
                            } finally {
                                event.target.value = "";
                            }
                        }}
                    />
                </label>
                <label>
                    Bulk items{" "}
                    <textarea
                        rows={6}
                        maxLength={32_000}
                        value={text}
                        required
                        aria-describedby="bulk-format"
                        onChange={(event) => {
                            resetReview();
                            setText(event.target.value);
                        }}
                    />
                </label>
                <p id="bulk-format">
                    One row per item. Use SKU or part number, quantity, and
                    optionally supplier. An optional header is{" "}
                    <code>sku,quantity,supplier</code>.
                </p>
                <button className="button navy" disabled={busy}>
                    Review bulk items
                </button>
            </form>
            {rows.length > 0 && (
                <section
                    ref={review}
                    tabIndex={-1}
                    aria-labelledby="bulk-review"
                >
                    <h2 id="bulk-review">
                        Review {rows.length}{" "}
                        {rows.length === 1 ? "row" : "rows"}
                    </h2>
                    <ul className="shopping-list shopping-review">
                        {rows.map((row) => (
                            <li key={row.line}>
                                <strong>
                                    {row.code} · Quantity {row.quantity}
                                </strong>
                                {row.matches.length ? (
                                    <label>
                                        Product for line {row.line}
                                        <select
                                            value={selected[row.line] ?? ""}
                                            onChange={(event) =>
                                                setSelected({
                                                    ...selected,
                                                    [row.line]:
                                                        event.target.value,
                                                })
                                            }
                                        >
                                            <option value="">
                                                Skip this row
                                            </option>
                                            {row.matches.map((p) => (
                                                <option
                                                    key={p.id}
                                                    value={p.id}
                                                    disabled={!canPurchase(p)}
                                                >
                                                    {p.name} · {p.supplier} ·{" "}
                                                    {p.sku} ·{" "}
                                                    {money(
                                                        Math.round(
                                                            p.price * 100,
                                                        ),
                                                    )}
                                                    /{p.unit}
                                                    {!canPurchase(p)
                                                        ? " · Unavailable"
                                                        : ""}
                                                </option>
                                            ))}
                                        </select>
                                    </label>
                                ) : (
                                    <p>
                                        No eligible match. Check the code and
                                        supplier.
                                    </p>
                                )}
                                {row.matches.find(
                                    ({ id }) => id === selected[row.line],
                                ) && (
                                    <small>
                                        {quantityRule(
                                            row.matches.find(
                                                ({ id }) =>
                                                    id === selected[row.line],
                                            )!,
                                        )}
                                    </small>
                                )}
                            </li>
                        ))}
                    </ul>
                    <button
                        className="button gold"
                        disabled={
                            !cart.ready ||
                            cart.saving ||
                            !Object.values(selected).some(Boolean)
                        }
                        onClick={() => void add()}
                    >
                        Add selected items to cart
                    </button>
                </section>
            )}
            <p role="status">{busy ? "Checking items…" : message}</p>
            {(error || cart.error) && <p role="alert">{error || cart.error}</p>}
            <Link href={viewCartHref(organization)}>View cart</Link>
        </>
    );
}
