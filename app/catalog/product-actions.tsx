"use client";

import { useState } from "react";
import Link from "next/link";
import {
    canPurchase,
    nextQuantity,
    quantityAllowed,
    type Product,
} from "@/lib/products";
import { addShoppingLines } from "@/lib/quick-order";
import { pricingHref } from "@/lib/catalog-query";
import useShoppingCart from "../use-shopping-cart";
import { updateShopping, viewCartHref } from "../shopping-actions";

export default function ProductActions({
    product,
    organization,
}: {
    product: Product;
    organization?: string;
}) {
    const cart = useShoppingCart(organization);
    const minimum = nextQuantity(product);
    const [quantity, setQuantity] = useState(String(minimum));
    const [message, setMessage] = useState("");
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);

    async function change(save = false) {
        setBusy(true);
        setMessage("");
        setError("");
        try {
            if (save) {
                await updateShopping(
                    {
                        action: "save",
                        id: product.id,
                        quantity: Number(quantity),
                    },
                    organization,
                );
                setMessage("Saved to your shopping list.");
            } else if (
                await cart.setCart(
                    addShoppingLines(cart.cart, [
                        { product, quantity: Number(quantity) },
                    ]),
                )
            ) {
                setMessage("Added to your cart.");
            }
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
        <div className="shopping-form">
            {canPurchase(product) && (
                <form
                    className="shopping-links"
                    onSubmit={(event) => {
                        event.preventDefault();
                        void change();
                    }}
                >
                    <label>
                        Quantity{" "}
                        <input
                            type="number"
                            min={minimum}
                            max={999}
                            step={product.orderMultiple ?? 1}
                            required
                            value={quantity}
                            onChange={(event) =>
                                setQuantity(event.target.value)
                            }
                        />
                    </label>
                    <button
                        className="button gold"
                        disabled={
                            !cart.ready ||
                            cart.saving ||
                            busy ||
                            !quantityAllowed(product, Number(quantity))
                        }
                    >
                        Add to cart
                    </button>
                    <Link href={viewCartHref(organization)}>View cart</Link>
                </form>
            )}
            {cart.account && (
                <button
                    className="button navy"
                    type="button"
                    disabled={
                        busy || Number(quantity) < 1 || Number(quantity) > 999
                    }
                    onClick={() => void change(true)}
                >
                    Save to shopping list
                </button>
            )}
            {cart.account && (
                <Link href={pricingHref("/account/shopping", organization)}>
                    Your shopping list
                </Link>
            )}
            {!cart.account && !cart.punchout && cart.ready && (
                <Link
                    href={`/sign-in?${new URLSearchParams({ returnTo: pricingHref(`/catalog/${encodeURIComponent(product.id)}`, organization) })}`}
                >
                    Sign in to save products
                </Link>
            )}
            <span role="status">{message}</span>
            {(error || cart.error) && <p role="alert">{error || cart.error}</p>}
        </div>
    );
}
