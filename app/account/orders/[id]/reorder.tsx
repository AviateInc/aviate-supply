"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { money } from "@/lib/products";

type Preview = {
    lines: {
        id: string;
        supplier: string;
        sku: string;
        name: string;
        quantity: number;
        previousCents: number;
        currentCents: number | null;
    }[];
    preview: string;
    organization: string;
    organizationName: string | null;
};

export default function Reorder({ orderId }: { orderId: string }) {
    const [preview, setPreview] = useState<Preview | null>(null);
    const [saved, setSaved] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const locked = useRef(false);
    const mergeId = useRef("");

    async function request(action: "preview" | "add") {
        if (locked.current || (action === "add" && !preview)) return;
        locked.current = true;
        setBusy(true);
        setError("");
        try {
            const response = await fetch(
                `/api/account/orders/${orderId}/reorder`,
                {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(
                        action === "add"
                            ? {
                                  action,
                                  preview: preview?.preview,
                                  mergeId: mergeId.current,
                              }
                            : { action },
                    ),
                    signal: AbortSignal.timeout(15_000),
                },
            );
            const data = await response.json();
            if (!response.ok) {
                if (action === "add" && response.status === 409)
                    setPreview(null);
                throw new Error(
                    data.error || "Reordering is temporarily unavailable.",
                );
            }
            if (action === "preview") {
                mergeId.current = crypto.randomUUID();
                setPreview(data);
            } else {
                setSaved(true);
            }
        } catch (problem) {
            setError(
                problem instanceof Error
                    ? problem.message
                    : "Reordering is temporarily unavailable.",
            );
        } finally {
            locked.current = false;
            setBusy(false);
        }
    }

    return (
        <section className="account-card">
            <h2>Reorder</h2>
            {error && (
                <p className="error" role="alert">
                    {error}
                </p>
            )}
            {saved && preview ? (
                <>
                    <p role="status">
                        Available quantities are saved to your cart.
                    </p>
                    <Link
                        className="button navy"
                        href={{
                            pathname: "/",
                            query: {
                                cart: "open",
                                organization: preview.organization,
                            },
                        }}
                        prefetch={false}
                    >
                        View cart
                    </Link>
                </>
            ) : preview ? (
                <>
                    <p>
                        {preview.organizationName
                            ? `Prices for ${preview.organizationName}`
                            : "Public prices"}
                    </p>
                    <div className="workspace-table">
                        <table aria-label="Current reorder prices">
                            <thead>
                                <tr>
                                    <th scope="col">Product</th>
                                    <th scope="col">Quantity</th>
                                    <th scope="col">Previous unit price</th>
                                    <th scope="col">Current unit price</th>
                                </tr>
                            </thead>
                            <tbody>
                                {preview.lines.map((line) => (
                                    <tr key={line.id}>
                                        <th scope="row">
                                            {line.name}
                                            <br />
                                            {line.supplier} · {line.sku}
                                        </th>
                                        <td>{line.quantity}</td>
                                        <td>{money(line.previousCents)}</td>
                                        <td>
                                            {line.currentCents === null
                                                ? "Unavailable"
                                                : money(line.currentCents)}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    <p>
                        The cart keeps the higher quantity for items already in
                        it.
                    </p>
                    <button
                        type="button"
                        className="button gold"
                        disabled={
                            busy ||
                            !preview.lines.some(
                                ({ currentCents }) => currentCents !== null,
                            )
                        }
                        onClick={() => void request("add")}
                    >
                        Save available items to cart
                    </button>
                </>
            ) : (
                <button
                    type="button"
                    className="button navy"
                    disabled={busy}
                    onClick={() => void request("preview")}
                >
                    Review current prices
                </button>
            )}
        </section>
    );
}
