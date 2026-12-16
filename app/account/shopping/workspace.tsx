"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { pricingHref } from "@/lib/catalog-query";
import {
    canPurchase,
    money,
    quantityAllowed,
    type Product,
} from "@/lib/products";
import { addShoppingLines } from "@/lib/quick-order";
import useShoppingCart from "../../use-shopping-cart";
import { updateShopping, viewCartHref } from "../../shopping-actions";

export default function ShoppingWorkspace({
    organization,
    saved,
    previous,
}: {
    organization: string;
    saved: { id: string; quantity: number; product: Product | null }[];
    previous?: { id: string; note: string; version: number };
}) {
    const router = useRouter();
    const cart = useShoppingCart(organization);
    const account = cart.account;
    const [note, setNote] = useState(previous?.note ?? "");
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState("");
    const [error, setError] = useState("");
    const request = useRef<{ key: string; id: string } | null>(null);

    async function act(operation: () => Promise<void>) {
        setError("");
        setMessage("");
        setBusy(true);
        try {
            await operation();
        } catch (problem) {
            setError(
                problem instanceof Error
                    ? problem.message
                    : "Please try again.",
            );
        } finally {
            setBusy(false);
        }
    }

    return (
        <>
            <section aria-labelledby="saved-products">
                <h2 id="saved-products">Saved products</h2>
                {!saved.length && (
                    <p>
                        Save products from a product page or move items from
                        your cart.
                    </p>
                )}
                <ul className="shopping-list shopping-review">
                    {saved.map(({ id, quantity, product }) => (
                        <li key={id}>
                            {product ? (
                                <Link
                                    href={pricingHref(
                                        `/catalog/${encodeURIComponent(id)}`,
                                        organization,
                                    )}
                                >
                                    {product.name}
                                </Link>
                            ) : (
                                <strong>Unavailable product</strong>
                            )}
                            <p>
                                Saved quantity {quantity}
                                {product &&
                                    ` · ${money(Math.round(product.price * 100))} / ${product.unit}`}
                            </p>
                            {product &&
                                canPurchase(product) &&
                                !quantityAllowed(product, quantity) && (
                                    <p>
                                        Order quantities changed. Open the
                                        product to select a valid quantity.
                                    </p>
                                )}
                            <div className="shopping-links">
                                {product &&
                                    canPurchase(product) &&
                                    quantityAllowed(product, quantity) && (
                                        <button
                                            className="button gold"
                                            disabled={
                                                busy ||
                                                !cart.ready ||
                                                cart.saving
                                            }
                                            onClick={() =>
                                                void act(async () => {
                                                    if (
                                                        await cart.setCart(
                                                            addShoppingLines(
                                                                cart.cart,
                                                                [
                                                                    {
                                                                        product,
                                                                        quantity,
                                                                    },
                                                                ],
                                                            ),
                                                        )
                                                    )
                                                        setMessage(
                                                            `Added ${product.name} to the cart.`,
                                                        );
                                                })
                                            }
                                        >
                                            Add to cart
                                        </button>
                                    )}
                                <button
                                    className="button navy"
                                    disabled={busy}
                                    onClick={() =>
                                        void act(async () => {
                                            await updateShopping(
                                                { action: "remove", id },
                                                organization,
                                            );
                                            router.refresh();
                                            setMessage(
                                                "Removed from your shopping list.",
                                            );
                                        })
                                    }
                                >
                                    Remove
                                    <span className="sr-only">
                                        {" "}
                                        {product?.name ??
                                            "unavailable product"}{" "}
                                        from shopping list
                                    </span>
                                </button>
                            </div>
                        </li>
                    ))}
                </ul>
            </section>
            <section id="request-quote" aria-labelledby="quote-heading">
                <h2 id="quote-heading">
                    {previous
                        ? `Request version ${previous.version + 1}`
                        : "Request a cart quote"}
                </h2>
                <p>
                    Each request records current merchandise prices for seven
                    days. Checkout rechecks prices and availability. Freight and
                    tax are outside this quote.
                </p>
                <p>
                    {!cart.ready
                        ? "Loading saved cart…"
                        : account?.items.length &&
                            account.subtotalCents !== null
                          ? `${account.items.length} cart lines · ${money(account.subtotalCents)}`
                          : "Add eligible items to your cart and resolve unavailable products or quantities."}{" "}
                    <Link href={viewCartHref(organization)}>View cart</Link>
                </p>
                <form
                    className="shopping-form"
                    onSubmit={(event) => {
                        event.preventDefault();
                        if (
                            !account?.items.length ||
                            account.subtotalCents === null
                        )
                            return;
                        void act(async () => {
                            const data = {
                                action: "request",
                                revision: account.revision,
                                expectedSubtotalCents: account.subtotalCents,
                                note,
                                previousId: previous?.id,
                            };
                            const key = JSON.stringify(data);
                            if (request.current?.key !== key)
                                request.current = {
                                    key,
                                    id: crypto.randomUUID(),
                                };
                            await updateShopping(
                                { ...data, id: request.current.id },
                                organization,
                            );
                            setMessage(
                                "Quote recorded. Find it under quote history.",
                            );
                            if (previous)
                                router.replace(
                                    pricingHref(
                                        "/account/shopping",
                                        organization,
                                    ) + "#quote-history",
                                );
                            router.refresh();
                        });
                    }}
                >
                    <label>
                        Note for this quote (optional)
                        <textarea
                            rows={3}
                            maxLength={1000}
                            value={note}
                            onChange={(event) => setNote(event.target.value)}
                        />
                    </label>
                    <button
                        className="button gold"
                        disabled={
                            busy ||
                            !cart.ready ||
                            !account?.items.length ||
                            account.subtotalCents === null
                        }
                    >
                        Request {previous ? "updated quote" : "quote"}
                    </button>
                </form>
            </section>
            <p role="status">{message}</p>
            {(error || cart.error) && <p role="alert">{error || cart.error}</p>}
        </>
    );
}

export function ConvertQuote({
    quoteId,
    organization,
}: {
    quoteId: string;
    organization: string;
}) {
    const router = useRouter();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    async function convert() {
        setBusy(true);
        setError("");
        try {
            await updateShopping(
                { action: "convert", id: quoteId },
                organization,
            );
            router.push(pricingHref("/checkout", organization));
        } catch (problem) {
            setError(
                problem instanceof Error
                    ? problem.message
                    : "Unable to use this quote.",
            );
            setBusy(false);
        }
    }
    return (
        <div>
            <button
                className="button gold"
                disabled={busy}
                onClick={() => void convert()}
            >
                Use quote at checkout
            </button>
            {error && <p role="alert">{error}</p>}
        </div>
    );
}
