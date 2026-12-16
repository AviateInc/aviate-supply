"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { SavedAddress } from "@/lib/address-fields";
import { pricingHref } from "@/lib/catalog-query";
import { money } from "@/lib/products";

type Review = {
    address: SavedAddress;
    billingAddress: SavedAddress;
    organization: string | null;
    lines: {
        id: string;
        name: string;
        sku: string;
        quantity: number;
        unitCents: number;
    }[];
    subtotalCents: number;
    pricesChanged: boolean;
    reviewToken: string | null;
};

type Receipt = { orderId: string; subtotalCents: number };

function AddressPreview({ address }: { address: SavedAddress }) {
    return (
        <address>
            {address.recipient}
            <br />
            {address.company && (
                <>
                    {address.company}
                    <br />
                </>
            )}
            {address.line1}
            <br />
            {address.line2 && (
                <>
                    {address.line2}
                    <br />
                </>
            )}
            {address.city}, {address.region} {address.postalCode}
        </address>
    );
}

async function post(url: string, body: object) {
    const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
    });
    return { response, data: await response.json() };
}

export default function CheckoutReview({
    ownerId,
    organization,
    organizationName,
    shippingAddresses,
    billingAddresses,
    approvedDestinationsRequired,
    cartRevision,
    cartSize,
    subtotalCents,
    sandbox,
}: {
    ownerId: string;
    organization: string;
    organizationName: string | null;
    shippingAddresses: SavedAddress[];
    billingAddresses: SavedAddress[];
    approvedDestinationsRequired: boolean;
    cartRevision: number;
    cartSize: number;
    subtotalCents: number | null;
    sandbox: boolean;
}) {
    const router = useRouter();
    const [addressId, setAddressId] = useState("");
    const [billingId, setBillingId] = useState("");
    const [review, setReview] = useState<Review | null>(null);
    const [receipt, setReceipt] = useState<Receipt | null>(null);
    const [pending, setPending] = useState<string | null>(null);
    const [loaded, setLoaded] = useState(!sandbox);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const locked = useRef(false);
    const retryKey = `aviate-checkout-confirmation:${ownerId}:${organization}`;
    const address =
        shippingAddresses.find(({ id }) => id === addressId) ??
        shippingAddresses.find(({ defaultShipping }) => defaultShipping) ??
        shippingAddresses[0];
    const shippingCanBill = billingAddresses.some(
        ({ id }) => id === address?.id,
    );
    const savedBilling =
        billingId === "shipping" && shippingCanBill
            ? undefined
            : (billingAddresses.find(({ id }) => id === billingId) ??
              billingAddresses.find(({ defaultBilling }) => defaultBilling) ??
              (shippingCanBill ? undefined : billingAddresses[0]));
    const billing = savedBilling ?? (shippingCanBill ? address : undefined);
    const catalog = pricingHref("/", organization);
    const reviewToken = review?.reviewToken;

    useEffect(() => {
        if (!sandbox) return;
        const restore = window.setTimeout(() => {
            try {
                setPending(sessionStorage.getItem(retryKey));
            } catch {
                // The current page can still retry if browser storage is unavailable.
            }
            setLoaded(true);
        }, 0);
        return () => window.clearTimeout(restore);
    }, [retryKey, sandbox]);

    function savePending(value: string | null) {
        setPending(value);
        try {
            if (value) sessionStorage.setItem(retryKey, value);
            else sessionStorage.removeItem(retryKey);
        } catch {
            // Keep the review token in memory for retries on this page.
        }
    }

    async function reviewCart(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!address || !billing || !loaded || pending || locked.current)
            return;
        locked.current = true;
        setBusy(true);
        setError("");
        setReview(null);
        try {
            const { response, data } = await post(
                pricingHref("/api/checkout/review", organization),
                {
                    addressId: address.id,
                    addressRevision: address.revision,
                    billingAddress: {
                        id: billing.id,
                        revision: billing.revision,
                    },
                    cartRevision,
                    expectedSubtotalCents: subtotalCents,
                },
            );
            if (!response.ok) {
                if (response.status === 409) router.refresh();
                throw new Error(
                    data.error || "Checkout review is unavailable.",
                );
            }
            setReview(data);
        } catch (problem) {
            setError(
                problem instanceof Error
                    ? problem.message
                    : "Checkout review is unavailable.",
            );
        } finally {
            locked.current = false;
            setBusy(false);
        }
    }

    async function confirm(token: string) {
        if (locked.current) return;
        locked.current = true;
        setBusy(true);
        setError("");
        savePending(token);
        try {
            const { response, data } = await post("/api/checkout/confirm", {
                reviewToken: token,
            });
            if (!response.ok) {
                if (response.status === 409 || response.status === 400) {
                    savePending(null);
                    setReview(null);
                    router.refresh();
                }
                throw new Error(data.error || "Retry this order confirmation.");
            }
            setReceipt(data);
            savePending(null);
            setReview(null);
            router.refresh();
        } catch (problem) {
            setError(
                problem instanceof Error
                    ? problem.message
                    : "Retry this order confirmation.",
            );
        } finally {
            locked.current = false;
            setBusy(false);
        }
    }

    return (
        <>
            <section className="account-intro">
                <h1>{sandbox ? "Sandbox checkout" : "Checkout review"}</h1>
                <p>Buying for {organizationName ?? "your personal account"}</p>
                <div className="shopping-links">
                    <Link href={catalog}>Back to storefront</Link>
                    {organization !== "public" && (
                        <Link
                            href={`/account/organizations/${organization}/purchasing`}
                        >
                            Organization purchasing
                        </Link>
                    )}
                </div>
            </section>
            {error && (
                <p className="error" role="alert">
                    {error}
                </p>
            )}
            {receipt ? (
                <section className="account-card" role="status">
                    <h2>Sandbox order confirmed</h2>
                    <p>Order {receipt.orderId}</p>
                    <p>Subtotal {money(receipt.subtotalCents)}</p>
                    <p>Your order is saved for simulated fulfillment.</p>
                    <Link
                        className="button navy"
                        href={`/account/orders/${receipt.orderId}`}
                        prefetch={false}
                    >
                        View order
                    </Link>
                    <a
                        className="button navy"
                        href={`/api/account/orders/${receipt.orderId}/receipt`}
                        download
                    >
                        Download sandbox receipt
                    </a>
                </section>
            ) : pending ? (
                <section className="account-card">
                    <h2>Order confirmation</h2>
                    <p>
                        Retry the same confirmation to retrieve your sandbox
                        order.
                    </p>
                    <button
                        type="button"
                        className="button navy"
                        disabled={busy}
                        onClick={() => void confirm(pending)}
                    >
                        {busy ? "Confirming…" : "Retry order confirmation"}
                    </button>
                </section>
            ) : review ? (
                <section className="account-card">
                    <h2>Review your order</h2>
                    <p>
                        Buying for{" "}
                        {review.organization ?? "your personal account"}
                    </p>
                    <h3>Shipping address</h3>
                    <AddressPreview address={review.address} />
                    {review.address.instructions && (
                        <p>
                            Delivery instructions: {review.address.instructions}
                        </p>
                    )}
                    <h3>Billing address</h3>
                    {review.billingAddress.id === review.address.id ? (
                        <p>Same as shipping address</p>
                    ) : (
                        <AddressPreview address={review.billingAddress} />
                    )}
                    {review.pricesChanged && (
                        <p className="notice" role="status">
                            Prices changed since you opened the cart. Review the
                            updated subtotal below.
                        </p>
                    )}
                    <div className="workspace-table">
                        <table aria-label="Checkout items">
                            <thead>
                                <tr>
                                    <th scope="col">Item</th>
                                    <th scope="col">Quantity</th>
                                    <th scope="col">Unit price</th>
                                    <th scope="col">Line total</th>
                                </tr>
                            </thead>
                            <tbody>
                                {review.lines.map((item) => (
                                    <tr key={item.id}>
                                        <th scope="row">
                                            {item.name} · {item.sku}
                                        </th>
                                        <td>{item.quantity}</td>
                                        <td>{money(item.unitCents)}</td>
                                        <td>
                                            {money(
                                                item.unitCents * item.quantity,
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    <p>
                        <strong>
                            USD subtotal {money(review.subtotalCents)}
                        </strong>{" "}
                        before shipping and tax.
                    </p>
                    {reviewToken ? (
                        <button
                            type="button"
                            className="button gold"
                            disabled={busy}
                            onClick={() => void confirm(reviewToken)}
                        >
                            Confirm sandbox order
                        </button>
                    ) : (
                        <p>Prices verified for this review.</p>
                    )}
                    <button
                        type="button"
                        className="text-button"
                        onClick={() => setReview(null)}
                    >
                        Change addresses
                    </button>
                </section>
            ) : (
                <section className="account-card">
                    <h2>Shipping and billing</h2>
                    {!address || !billing ? (
                        <p>
                            {approvedDestinationsRequired
                                ? "Ask your organization administrator to add active shipping and billing destinations."
                                : "Save a shipping address to review your order."}
                        </p>
                    ) : (
                        <form
                            className="organization-form"
                            onSubmit={reviewCart}
                        >
                            <label>
                                {approvedDestinationsRequired
                                    ? "Approved shipping destination"
                                    : "Saved shipping address"}
                                <select
                                    value={address?.id ?? ""}
                                    onChange={(event) =>
                                        setAddressId(event.target.value)
                                    }
                                >
                                    {shippingAddresses.map((saved) => (
                                        <option key={saved.id} value={saved.id}>
                                            {saved.label} · {saved.line1},{" "}
                                            {saved.city}, {saved.region}
                                        </option>
                                    ))}
                                </select>
                            </label>
                            <label>
                                {approvedDestinationsRequired
                                    ? "Approved billing destination"
                                    : "Saved billing address"}
                                <select
                                    value={savedBilling?.id ?? "shipping"}
                                    onChange={(event) =>
                                        setBillingId(event.target.value)
                                    }
                                >
                                    {shippingCanBill && (
                                        <option value="shipping">
                                            Same as shipping address
                                        </option>
                                    )}
                                    {billingAddresses.map((saved) => (
                                        <option key={saved.id} value={saved.id}>
                                            {saved.label} · {saved.line1},{" "}
                                            {saved.city}, {saved.region}
                                        </option>
                                    ))}
                                </select>
                            </label>
                            {cartSize ? (
                                <p>
                                    {cartSize} cart{" "}
                                    {cartSize === 1 ? "line" : "lines"}
                                    {subtotalCents !== null && (
                                        <>
                                            {" "}
                                            · Current subtotal{" "}
                                            {money(subtotalCents)}
                                        </>
                                    )}
                                </p>
                            ) : (
                                <p>
                                    Add items to your cart before reviewing
                                    checkout.
                                </p>
                            )}
                            <button
                                className="button gold"
                                disabled={busy || !loaded || !cartSize}
                            >
                                {busy ? "Reviewing…" : "Review order"}
                            </button>
                        </form>
                    )}
                    {!approvedDestinationsRequired && (
                        <Link href="/account/addresses">
                            Manage saved addresses
                        </Link>
                    )}
                </section>
            )}
        </>
    );
}
