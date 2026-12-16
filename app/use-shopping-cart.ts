"use client";

import { useEffect, useRef, useState, type SetStateAction } from "react";
import type { Product } from "@/lib/products";
import { pricingHref } from "@/lib/catalog-query";
import {
    cartLinesSchema,
    guestCartSchema,
    type CartLine,
    type GuestCart,
} from "@/lib/cart-lines";

const guestKey = "aviate-supply-guest-cart-v2";
const legacyKey = "aviate-supply-cart-v1";

type AccountCart = {
    ownerId: string;
    revision: number;
    items: CartLine[];
    products: Product[];
    subtotalCents: number | null;
    unavailable: string[];
    mode: "demo" | "live";
};

function guest(): GuestCart {
    const stored = localStorage.getItem(guestKey);
    if (stored) return guestCartSchema.parse(JSON.parse(stored));

    const legacy = cartLinesSchema.parse(
        JSON.parse(localStorage.getItem(legacyKey) || "[]"),
    );
    const value = { mergeId: crypto.randomUUID(), items: legacy };

    if (legacy.length) {
        localStorage.setItem(guestKey, JSON.stringify(value));
        localStorage.removeItem(legacyKey);
    }

    return value;
}

export default function useShoppingCart(organization?: string) {
    const cartUrl = pricingHref("/api/cart", organization);
    const [cart, setLines] = useState<CartLine[]>([]);
    const [ready, setReady] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const [punchout, setPunchout] = useState<{ buyer: string } | null>(null);
    const [account, setAccount] = useState<AccountCart | null>(null);
    const [pendingGuest, setPendingGuest] = useState<GuestCart | null>(null);

    const current = useRef<CartLine[]>([]);
    const saved = useRef<AccountCart | null>(null);
    const scope = useRef("loading");
    const storageKey = useRef(legacyKey);
    const locked = useRef(false);
    const generation = useRef(0);

    function apply(items: CartLine[]) {
        current.current = items;
        setLines(items);
    }

    function applyAccount(value: AccountCart) {
        saved.current = value;
        setAccount(value);
        apply(value.items);
    }

    useEffect(() => {
        let cancelled = false;

        async function restore() {
            if (locked.current) return;
            const request = ++generation.current;
            scope.current = "loading";
            setReady(false);
            current.current = [];
            setLines([]);
            saved.current = null;
            setAccount(null);
            setPunchout(null);
            setPendingGuest(null);
            setError("");

            try {
                const check = await fetch("/api/punchout/session", {
                    cache: "no-store",
                });
                if (!check.ok)
                    throw Error(
                        "Unable to verify the shopping session. Refresh before continuing.",
                    );
                const buyer = await check.json();

                if (cancelled || request !== generation.current) return;
                if (buyer?.buyer) {
                    storageKey.current =
                        "aviate-supply-punchout-" + buyer.cartNamespace;
                    const items = cartLinesSchema.parse(
                        JSON.parse(
                            localStorage.getItem(storageKey.current) || "[]",
                        ),
                    );
                    scope.current = "punchout";
                    setPunchout(buyer);
                    current.current = items;
                    setLines(items);
                } else {
                    const response = await fetch(cartUrl, {
                        cache: "no-store",
                    });

                    if (cancelled || request !== generation.current) return;
                    if (response.status === 401) {
                        const value = guest();
                        scope.current = "guest";
                        current.current = value.items;
                        setLines(value.items);
                    } else {
                        const value = await response.json();
                        if (!response.ok)
                            throw Error(
                                value.error ||
                                    "Your saved cart is unavailable. Refresh to try again.",
                            );

                        scope.current = "account";
                        saved.current = value;
                        setAccount(value);
                        current.current = value.items;
                        setLines(value.items);

                        try {
                            const local = guest();
                            if (local.items.length) setPendingGuest(local);
                        } catch {
                            setError(
                                "The browser guest cart could not be read. Your account cart is safe.",
                            );
                        }
                    }
                }

                if (!cancelled && request === generation.current)
                    setReady(true);
            } catch (problem) {
                if (!cancelled && request === generation.current)
                    setError(
                        problem instanceof Error
                            ? problem.message
                            : "Unable to restore your cart.",
                    );
            }
        }

        function visible() {
            if (document.visibilityState === "visible") void restore();
        }

        function invalidateRequests() {
            generation.current++;
        }

        void restore();
        window.addEventListener("focus", visible);
        document.addEventListener("visibilitychange", visible);

        return () => {
            cancelled = true;
            invalidateRequests();
            window.removeEventListener("focus", visible);
            document.removeEventListener("visibilitychange", visible);
        };
    }, [cartUrl]);

    async function request(input: unknown) {
        const response = await fetch(cartUrl, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(input),
        });
        const value = await response.json();

        if (!response.ok) {
            if (response.status === 409) {
                const refreshed = await fetch(cartUrl, {
                    cache: "no-store",
                });
                if (refreshed.ok) {
                    const latest = await refreshed.json();

                    if (latest.ownerId === saved.current?.ownerId) {
                        applyAccount(latest);
                    } else {
                        apply([]);
                        saved.current = null;
                        setAccount(null);
                        setReady(false);
                        scope.current = "loading";
                    }
                }
            }

            if (response.status === 401 || response.status === 403) {
                apply([]);
                saved.current = null;
                setAccount(null);
                setReady(false);
                scope.current = "loading";
            }

            throw Error(
                value.error ||
                    "Your cart could not be saved. Refresh to check the latest items.",
            );
        }

        return value as AccountCart;
    }

    async function setCart(
        update: SetStateAction<CartLine[]>,
        saveForLater?: string,
    ): Promise<boolean> {
        if (locked.current || scope.current === "loading") {
            setError("Wait for your cart to finish loading or saving.");
            return false;
        }

        let items: CartLine[];

        try {
            items = cartLinesSchema.parse(
                typeof update === "function" ? update(current.current) : update,
            );
        } catch {
            setError(
                "Use up to 100 distinct items with quantities from 1 to 999.",
            );
            return false;
        }

        setError("");

        if (scope.current !== "account") {
            try {
                if (scope.current === "guest") {
                    localStorage.setItem(
                        guestKey,
                        JSON.stringify({ mergeId: crypto.randomUUID(), items }),
                    );
                    localStorage.removeItem(legacyKey);
                } else
                    localStorage.setItem(
                        storageKey.current,
                        JSON.stringify(items),
                    );
            } catch {
                setError(
                    "Browser storage is unavailable. These items will last only for this visit.",
                );
            }

            apply(items);
            return true;
        }

        const owner = saved.current!;
        const requestGeneration = generation.current;
        locked.current = true;
        setSaving(true);

        try {
            const value = await request({
                action: "replace",
                ownerId: owner.ownerId,
                revision: owner.revision,
                catalogMode: owner.mode,
                items,
                saveForLater,
            });
            if (requestGeneration === generation.current) applyAccount(value);
            return true;
        } catch (problem) {
            setError(
                problem instanceof Error
                    ? problem.message
                    : "Your cart could not be saved.",
            );
            return false;
        } finally {
            locked.current = false;
            setSaving(false);
        }
    }

    async function mergeGuest() {
        if (locked.current || !saved.current || !pendingGuest) return;
        locked.current = true;
        setSaving(true);
        setError("");

        try {
            const latest = guest();
            if (latest.mergeId !== pendingGuest.mergeId) {
                setPendingGuest(latest.items.length ? latest : null);
                throw Error(
                    "The guest cart changed in another tab. Review it before merging.",
                );
            }

            // Persist the merge ID and guest snapshot before sending, so a lost reply can be retried safely.
            localStorage.setItem(guestKey, JSON.stringify(pendingGuest));
            const value = await request({
                action: "merge",
                ownerId: saved.current.ownerId,
                mergeId: pendingGuest.mergeId,
                catalogMode: saved.current.mode,
                items: pendingGuest.items,
            });
            applyAccount(value);
            const remaining = guest();

            if (remaining.mergeId === pendingGuest.mergeId) {
                localStorage.removeItem(guestKey);
                localStorage.removeItem(legacyKey);
                setPendingGuest(null);
            } else {
                setPendingGuest(remaining.items.length ? remaining : null);
            }
        } catch (problem) {
            setError(
                problem instanceof Error
                    ? problem.message
                    : "The guest cart could not be merged.",
            );
        } finally {
            locked.current = false;
            setSaving(false);
        }
    }

    function discardGuest() {
        try {
            const latest = guest();

            if (latest.mergeId === pendingGuest?.mergeId) {
                localStorage.removeItem(guestKey);
                localStorage.removeItem(legacyKey);
                setPendingGuest(null);
            } else {
                setPendingGuest(latest.items.length ? latest : null);
                setError(
                    "The guest cart changed in another tab. Review it before discarding.",
                );
            }
        } catch {
            setError("The guest cart could not be cleared.");
        }
    }

    return {
        cart,
        setCart,
        ready,
        punchout,
        account,
        saving,
        error,
        pendingGuest,
        mergeGuest,
        discardGuest,
    };
}
