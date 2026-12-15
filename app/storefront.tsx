"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import {
    Search,
    ShoppingBag,
    Menu,
    X,
    Plus,
    Minus,
    Package,
    ShieldCheck,
    Building2,
    Headphones,
    Wrench,
    HardHat,
    LampDesk,
    SprayCan,
    Lightbulb,
    ChevronDown,
    SlidersHorizontal,
    Check,
    Trash2,
} from "lucide-react";
import { categories, money, type Product } from "@/lib/products";
import type { CatalogPage } from "@/lib/catalog";
import {
    allCategories,
    allSuppliers,
    catalogHref,
    catalogPageSize,
    catalogSearchLimit,
    pricingHref,
    type CatalogFilters,
    type CatalogPosition,
    type CatalogSort,
} from "@/lib/catalog-query";
import { demoProductsById } from "@/lib/demo-catalog";
import ProductArt from "./product-art";
import ThemeToggle from "./theme-toggle";
import SupplierBrand from "./supplier-brand";
import AccountLink from "./account-link";
import useShoppingCart from "./use-shopping-cart";
import CatalogPagination from "./catalog-pagination";

export default function Storefront({
    catalog,
    filters,
    organizations,
    sandboxCheckout,
    openCart,
}: {
    catalog: CatalogPage;
    filters: CatalogFilters;
    organizations: { id: string; name: string }[];
    sandboxCheckout: boolean;
    openCart: boolean;
}) {
    const { products: visible, mode } = catalog;
    const { q: query, category, supplier, sort, organization } = filters;
    const router = useRouter();
    const [catalogPending, startCatalogNavigation] = useTransition();
    const [lookup, setLookup] = useState<{
        key: string;
        products: Product[] | null;
    } | null>(null);
    const {
        cart,
        setCart,
        ready,
        punchout,
        account,
        saving: cartSaving,
        error: cartError,
        pendingGuest,
        mergeGuest,
        discardGuest,
    } = useShoppingCart(organization);
    const addressCheckout =
        account && !punchout && (mode === "live" || sandboxCheckout);
    const [cartOpen, setCartOpen] = useState(openCart);
    const [selected, setSelected] = useState<Product | null>(null);
    const [checkout, setCheckout] = useState(false);
    const [result, setResult] = useState("");
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const [menu, setMenu] = useState(false);
    const drawer = useRef<HTMLDialogElement>(null);
    const detail = useRef<HTMLDialogElement>(null);
    useEffect(() => {
        if (cartOpen) drawer.current?.showModal();
        else drawer.current?.close();
    }, [cartOpen]);
    useEffect(() => {
        if (selected) detail.current?.showModal();
        else detail.current?.close();
    }, [selected]);

    const cartIds = cart.map((line) => line.id);
    const lookupKey =
        !account && mode === "live" && cart.length
            ? JSON.stringify(cartIds)
            : "";
    useEffect(() => {
        if (!lookupKey) return;
        const controller = new AbortController();
        fetch(pricingHref("/api/catalog/items", organization), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: lookupKey,
            signal: controller.signal,
        })
            .then(async (response) => {
                if (!response.ok) throw new Error("Catalog lookup failed");
                const { products } = await response.json();
                if (!controller.signal.aborted)
                    setLookup({ key: lookupKey, products });
            })
            .catch(() => {
                if (!controller.signal.aborted)
                    setLookup({ key: lookupKey, products: null });
            });
        return () => controller.abort();
    }, [lookupKey, organization]);

    const count = cart.reduce((s, l) => s + l.quantity, 0);
    const checkedLookup = lookup?.key === lookupKey ? lookup : null;
    const cartProducts =
        account?.products ??
        (mode === "demo"
            ? demoProductsById(cartIds)
            : (checkedLookup?.products ?? []));
    const cartLookupMessage =
        lookupKey && !checkedLookup
            ? "Loading cart products…"
            : lookupKey && checkedLookup?.products === null
              ? "Cart products are temporarily unavailable. Refresh the page to try again."
              : "";
    const subtotal = account
        ? account.subtotalCents
        : cart.some(
                (line) =>
                    !cartProducts.some((product) => product.id === line.id),
            )
          ? null
          : cart.reduce(
                (s, l) =>
                    s +
                    Math.round(
                        (cartProducts.find((p) => p.id === l.id)?.price || 0) *
                            100,
                    ) *
                        l.quantity,
                0,
            );

    function add(id: string) {
        if (busy || cartSaving || !ready) return;
        setResult("");
        setError("");
        setCart((c) =>
            c.some((l) => l.id === id)
                ? c.map((l) =>
                      l.id === id
                          ? { ...l, quantity: Math.min(999, l.quantity + 1) }
                          : l,
                  )
                : [...c, { id, quantity: 1 }],
        );
    }

    function navigate(
        next: Partial<CatalogFilters>,
        position?: CatalogPosition,
    ) {
        startCatalogNavigation(() =>
            router.push(catalogHref({ ...filters, ...next }, position), {
                scroll: false,
            }),
        );
    }

    function browse(next = allCategories) {
        navigate({ category: next });
        document
            .getElementById("catalog")
            ?.scrollIntoView({ behavior: "smooth" });
        setMenu(false);
    }

    async function submit() {
        if (busy || cartSaving || !ready || subtotal === null) return;
        setBusy(true);
        setError("");

        try {
            const liveQuote = mode === "live" && !punchout;
            const response = await fetch(
                punchout
                    ? "/api/punchout/return"
                    : liveQuote
                      ? pricingHref("/api/checkout/quote", organization)
                      : "/api/checkout",
                {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(
                        liveQuote
                            ? { items: cart, expectedSubtotalCents: subtotal }
                            : { items: cart },
                    ),
                },
            );

            const data = await response.json();

            if (
                liveQuote &&
                response.status === 409 &&
                typeof data.subtotalCents === "number"
            )
                throw Error(
                    `${data.error} Current subtotal ${money(data.subtotalCents)}.`,
                );
            if (!response.ok)
                throw new Error(data.error || "Unable to continue");
            if (punchout) {
                const form = document.createElement("form");
                form.method = "POST";
                form.action = data.returnUrl;
                const input = document.createElement("input");
                input.type = "hidden";
                input.name = "cXML-urlencoded";
                input.value = data.xml;
                form.appendChild(input);
                document.body.appendChild(form);
                form.submit();
            } else if (liveQuote) {
                setResult(
                    `Cart pricing confirmed at ${money(data.subtotalCents)} before tax and shipping.`,
                );
                setCheckout(false);
            } else {
                if (!(await setCart([])))
                    throw Error(
                        "Demo validation completed, but your saved cart changed or could not be cleared. Review it and try again.",
                    );
                setResult(
                    `Demo checkout complete · ${data.reference}. ${money(data.subtotalCents)} in sample items. No payment was taken and no supplier order was placed.`,
                );
                setCheckout(false);
            }
        } catch (e) {
            setError(e instanceof Error ? e.message : "Please try again");
        } finally {
            setBusy(false);
        }
    }

    const categoryIcons = [HardHat, Wrench, LampDesk, SprayCan, Lightbulb];

    return (
        <>
            <div className="utility">
                <span>
                    THE AVIATE FAMILY <span className="utility-divider">/</span>{" "}
                    Supply for the work ahead.
                </span>
                <Link href="/procurement">Procurement & punchout</Link>
            </div>

            <header>
                <div className="header-main wrap">
                    <Link
                        className="brand"
                        href="/"
                        aria-label="Aviate Supply home"
                    >
                        <Image
                            src="/Aviate_gold.png"
                            alt="Aviate"
                            width={185}
                            height={122}
                            preload
                        />
                        <span>
                            SUPPLY
                            <span className="brand-rule" />
                        </span>
                    </Link>

                    <form
                        className="search"
                        onSubmit={(event) => {
                            event.preventDefault();
                            const query = String(
                                new FormData(event.currentTarget).get("q") ??
                                    "",
                            );
                            navigate({ q: query });
                            document
                                .getElementById("catalog")
                                ?.scrollIntoView({ behavior: "smooth" });
                        }}
                    >
                        <Search size={20} />

                        <input
                            aria-label="Search products"
                            placeholder="Find products, supplies, and more…"
                            key={query}
                            name="q"
                            defaultValue={query}
                            maxLength={catalogSearchLimit}
                        />

                        <button type="submit" disabled={catalogPending}>
                            Search
                        </button>
                    </form>

                    <button
                        className="cart-button"
                        onClick={() => setCartOpen(true)}
                        aria-label={`Open cart, ${count} items`}
                    >
                        <ShoppingBag size={23} />
                        <span>My cart</span>
                        <b>{count}</b>
                    </button>

                    <AccountLink />
                    <ThemeToggle />

                    <button
                        className="mobile-menu icon-button"
                        aria-label="Toggle navigation"
                        aria-expanded={menu}
                        onClick={() => setMenu(!menu)}
                    >
                        <Menu />
                    </button>
                </div>

                <nav
                    className={`wrap nav ${menu ? "expanded" : ""}`}
                    aria-label="Main navigation"
                >
                    <button className="all-categories" onClick={() => browse()}>
                        <Menu size={17} /> Shop all categories{" "}
                        <ChevronDown size={15} />
                    </button>

                    <button onClick={() => browse("Safety & PPE")}>
                        Safety & PPE
                    </button>

                    <button onClick={() => browse("Tools & equipment")}>
                        Tools & equipment
                    </button>

                    <button onClick={() => browse("Office supplies")}>
                        Office essentials
                    </button>

                    <button onClick={() => browse("Janitorial & facility")}>
                        Facility supplies
                    </button>

                    <Link href="/procurement" className="nav-business">
                        <Building2 size={16} /> For your organization
                    </Link>
                </nav>
            </header>

            <main id="main">
                <section className="hero wrap">
                    <div className="hero-copy">
                        <div className="eyebrow">
                            <span /> YOUR WORK. OUR MISSION.
                        </div>

                        <h1>
                            Equipped for
                            <br />
                            what comes <em>next.</em>
                        </h1>
                        <p>
                            From the office to the jobsite. The everyday
                            essentials and hardworking supplies that keep your
                            team moving.
                        </p>

                        <div className="hero-actions">
                            <button
                                className="button gold"
                                onClick={() => browse()}
                            >
                                Explore the catalog
                            </button>

                            <Link href="/procurement" className="hero-link">
                                Built for your organization
                            </Link>
                        </div>

                        <div className="hero-note">
                            <ShieldCheck size={17} /> One storefront. More
                            possibilities.
                        </div>
                    </div>

                    <div className="hero-visual">
                        <div className="visual-grid" />
                        <div className="orbit orbit-one" />
                        <div className="orbit orbit-two" />

                        <span className="visual-caption">
                            READY FOR THE EVERYDAY.
                        </span>

                        <div className="hero-object hero-drill">
                            <ProductArt kind="drill" color="#e5ba48" />
                        </div>

                        <div className="hero-object hero-paper">
                            <ProductArt kind="paper" color="#e0e9ee" />
                        </div>

                        <div className="hero-object hero-glasses">
                            <ProductArt kind="glasses" color="#c2ddcc" />
                        </div>

                        <div className="hero-label">
                            <Package size={20} />

                            <span>
                                Office. Facility. Field.
                                <small>All in one place.</small>
                            </span>
                        </div>

                        <div className="visual-coordinate">
                            AVIATE / SUPPLY DIVISION
                        </div>
                    </div>
                </section>

                <section
                    className="benefits wrap"
                    aria-label="Shopping benefits"
                >
                    <div>
                        <Package />

                        <span>
                            Everyday essentials
                            <small>Across your workplace</small>
                        </span>
                    </div>

                    <div>
                        <Building2 />
                        <span>
                            Business-minded
                            <small>Built around how you buy</small>
                        </span>
                    </div>

                    <div>
                        <ShieldCheck />
                        <span>
                            One Aviate experience
                            <small>Office to industrial</small>
                        </span>
                    </div>

                    <div>
                        <Headphones />
                        <span>
                            A human connection
                            <small>Support for your next step</small>
                        </span>
                    </div>
                </section>

                <section className="category-section wrap">
                    <div className="section-heading">
                        <div>
                            <span className="eyebrow dark">
                                FIND YOUR EVERYDAY
                            </span>
                            <h2>A place for every essential.</h2>
                        </div>

                        <button
                            className="text-button"
                            onClick={() => browse()}
                        >
                            View all categories
                        </button>
                    </div>

                    <div className="category-grid">
                        {categories.map((c, i) => {
                            const Icon = categoryIcons[i];

                            return (
                                <button
                                    key={c}
                                    onClick={() => browse(c)}
                                    className={
                                        category === c
                                            ? "category-card active"
                                            : "category-card"
                                    }
                                >
                                    <span className={`category-icon cat-${i}`}>
                                        <Icon size={29} strokeWidth={1.4} />
                                    </span>
                                    <span>{c}</span>
                                    <small>
                                        {
                                            [
                                                "Protection for the task",
                                                "Built to get it done",
                                                "Make work flow",
                                                "Care for your space",
                                                "Power your everyday",
                                            ][i]
                                        }
                                    </small>
                                </button>
                            );
                        })}
                    </div>
                </section>

                <section
                    id="catalog"
                    className="catalog-section wrap"
                    aria-busy={catalogPending}
                >
                    <div className="section-heading">
                        <div>
                            <span className="eyebrow dark">
                                THE WORKDAY LINEUP
                            </span>
                            <h2>
                                {category === "All essentials"
                                    ? "Small essentials. Big difference."
                                    : category}
                            </h2>
                        </div>

                        <span className="demo-tag">
                            {mode === "demo"
                                ? "Sample catalog · illustrative prices"
                                : "Public catalog"}
                        </span>
                    </div>

                    <div className="catalog-toolbar">
                        <div className="filter-tabs">
                            <button
                                className={
                                    category === "All essentials"
                                        ? "selected"
                                        : ""
                                }
                                onClick={() =>
                                    navigate({ category: allCategories })
                                }
                            >
                                All essentials
                            </button>

                            <button
                                className={
                                    category === "Safety & PPE"
                                        ? "selected"
                                        : ""
                                }
                                onClick={() =>
                                    navigate({ category: "Safety & PPE" })
                                }
                            >
                                Safety
                            </button>

                            <button
                                className={
                                    category === "Office supplies"
                                        ? "selected"
                                        : ""
                                }
                                onClick={() =>
                                    navigate({ category: "Office supplies" })
                                }
                            >
                                Office
                            </button>

                            <button
                                className={
                                    category === "Tools & equipment"
                                        ? "selected"
                                        : ""
                                }
                                onClick={() =>
                                    navigate({ category: "Tools & equipment" })
                                }
                            >
                                Tools
                            </button>
                        </div>

                        <div className="selects">
                            <details
                                className="supplier-filter"
                                onKeyDown={(event) => {
                                    if (event.key === "Escape") {
                                        event.currentTarget.open = false;
                                        event.currentTarget
                                            .querySelector("summary")
                                            ?.focus();
                                    }
                                }}
                                onBlur={(event) => {
                                    if (
                                        !event.currentTarget.contains(
                                            event.relatedTarget,
                                        )
                                    ) {
                                        event.currentTarget.open = false;
                                    }
                                }}
                            >
                                <summary
                                    aria-label={`Filter by supplier: ${supplier}`}
                                >
                                    <SlidersHorizontal size={15} />
                                    {supplier === "All suppliers" ? (
                                        "All suppliers"
                                    ) : (
                                        <SupplierBrand name={supplier} />
                                    )}
                                    <ChevronDown size={14} />
                                </summary>

                                <div
                                    className="supplier-options"
                                    role="group"
                                    aria-label="Filter by supplier"
                                >
                                    {[
                                        "All suppliers",
                                        "Grainger",
                                        "Staples",
                                    ].map((name) => (
                                        <button
                                            key={name}
                                            type="button"
                                            aria-pressed={supplier === name}
                                            onClick={(event) => {
                                                navigate({ supplier: name });
                                                const disclosure =
                                                    event.currentTarget.closest(
                                                        "details",
                                                    );

                                                if (disclosure) {
                                                    disclosure.open = false;
                                                    disclosure
                                                        .querySelector(
                                                            "summary",
                                                        )
                                                        ?.focus();
                                                }
                                            }}
                                        >
                                            {name === "All suppliers" ? (
                                                name
                                            ) : (
                                                <SupplierBrand name={name} />
                                            )}
                                            {supplier === name && (
                                                <Check
                                                    size={14}
                                                    aria-hidden="true"
                                                />
                                            )}
                                        </button>
                                    ))}
                                </div>
                            </details>

                            <label>
                                <select
                                    aria-label="Sort products"
                                    value={sort}
                                    onChange={(event) =>
                                        navigate({
                                            sort: event.target
                                                .value as CatalogSort,
                                        })
                                    }
                                >
                                    <option value="featured">Featured</option>
                                    <option value="low">
                                        Price: low to high
                                    </option>
                                    <option value="high">
                                        Price: high to low
                                    </option>
                                    <option value="name">Name: A–Z</option>
                                </select>

                                <ChevronDown size={14} />
                            </label>
                        </div>
                    </div>

                    {organizations.length > 0 && (
                        <label className="results-count">
                            {mode === "live" ? "Pricing for" : "Buying for"}{" "}
                            <select
                                value={organization ?? "public"}
                                onChange={(event) =>
                                    navigate({
                                        organization: event.target.value,
                                    })
                                }
                            >
                                <option value="public">
                                    {mode === "live"
                                        ? "Public pricing"
                                        : "Personal checkout"}
                                </option>
                                {organizations.map(({ id, name }) => (
                                    <option key={id} value={id}>
                                        {name}
                                    </option>
                                ))}
                            </select>
                        </label>
                    )}
                    <p className="results-count" aria-live="polite">
                        {catalog.mode === "demo" && catalog.total > 1
                            ? `${((catalog.page - 1) * catalogPageSize + 1).toLocaleString("en-US")}–${((catalog.page - 1) * catalogPageSize + visible.length).toLocaleString("en-US")} of ${catalog.total.toLocaleString("en-US")} products`
                            : `${visible.length} ${visible.length === 1 ? "product" : "products"}`}
                        {query && ` matching “${query}”`}
                    </p>

                    <div className="product-grid">
                        {visible.map((p) => (
                            <article className="product-card" key={p.id}>
                                <button
                                    className="product-image"
                                    onClick={() => setSelected(p)}
                                    aria-label={`View ${p.name}`}
                                >
                                    <span className="supplier-badge">
                                        <SupplierBrand name={p.supplier} />
                                    </span>

                                    <ProductArt kind={p.art} color={p.color} />

                                    <span className="view-detail">
                                        View details
                                    </span>
                                </button>

                                <div className="product-info">
                                    <span className="product-brand">
                                        {p.brand}
                                    </span>

                                    <button
                                        className="product-title"
                                        onClick={() => setSelected(p)}
                                    >
                                        {p.name}
                                    </button>

                                    <span className="product-sku">{p.sku}</span>
                                    <div className="product-bottom">
                                        <span className="price">
                                            {money(Math.round(p.price * 100))}
                                            <small>/ {p.unit}</small>
                                        </span>

                                        <button
                                            className="add-button"
                                            disabled={
                                                busy || cartSaving || !ready
                                            }
                                            onClick={() => add(p.id)}
                                            aria-label={`Add ${p.name} to cart`}
                                        >
                                            {cart.some((l) => l.id === p.id) ? (
                                                <Check size={18} />
                                            ) : (
                                                <Plus size={20} />
                                            )}
                                        </button>
                                    </div>
                                </div>
                            </article>
                        ))}
                    </div>

                    {!visible.length && (
                        <div className="empty-state">
                            <Search size={30} />

                            <h3>No products found</h3>
                            <p>Try another search or reset your filters.</p>

                            <button
                                className="button navy"
                                onClick={() =>
                                    navigate({
                                        q: "",
                                        category: allCategories,
                                        supplier: allSuppliers,
                                        sort: "featured",
                                    })
                                }
                            >
                                Reset filters
                            </button>
                        </div>
                    )}
                    <CatalogPagination
                        catalog={catalog}
                        filters={filters}
                        pending={catalogPending}
                        goToPage={(page) => navigate({}, { page })}
                    />
                </section>

                <section className="business-banner wrap">
                    <div className="banner-icon">
                        <Building2 size={39} strokeWidth={1.1} />
                    </div>

                    <div>
                        <span className="eyebrow">
                            BUILT AROUND YOUR BUSINESS
                        </span>

                        <h2>Your purchasing. Connected.</h2>
                        <p>
                            A familiar shopping experience, with a path to your
                            procurement workflow.
                        </p>
                    </div>

                    <Link className="button gold" href="/procurement">
                        Explore procurement
                    </Link>
                </section>

                <section className="supplier-strip wrap">
                    <span>BUILDING YOUR SUPPLY NETWORK</span>
                    <div>
                        <strong>
                            <SupplierBrand
                                name="Grainger"
                                prominent
                                showName={false}
                            />
                            <small>API catalog integration planned</small>
                        </strong>

                        <span className="strip-divider" />
                        <strong className="staples-word">
                            <SupplierBrand
                                name="Staples"
                                prominent
                                showName={false}
                            />
                            <small>cXML file integration planned</small>
                        </strong>
                    </div>

                    <p>Live supplier connections are in development.</p>
                </section>
            </main>

            <footer>
                <div className="wrap footer-main">
                    <div>
                        <Link className="footer-brand" href="/">
                            AVIATE <span>SUPPLY</span>
                        </Link>

                        <p>For the work ahead.</p>
                    </div>

                    <div>
                        <span>SHOP</span>
                        <button onClick={() => browse()}>All essentials</button>
                        <button onClick={() => browse("Office supplies")}>
                            Office supplies
                        </button>
                    </div>

                    <div>
                        <span>FOR BUSINESS</span>
                        <Link href="/procurement">Procurement & punchout</Link>
                        <Link href="/procurement#integrations">
                            Supplier integrations
                        </Link>
                    </div>

                    <div className="footer-note">
                        <span>DEVELOPMENT PREVIEW</span>
                        <p>
                            Sample products and pricing.
                            <br />
                            Purchasing is not live.
                        </p>
                    </div>
                </div>

                <div className="wrap footer-bottom">
                    <span>© {new Date().getFullYear()} Aviate Supply</span>
                    <span>Part of the Aviate family</span>
                </div>
            </footer>

            <div className="sr-only" aria-live="polite">
                {count} items in your cart
            </div>

            <dialog
                ref={drawer}
                className="cart-dialog"
                aria-labelledby="cart-title"
                onCancel={() => setCartOpen(false)}
                onClick={(e) => {
                    if (e.target === e.currentTarget) setCartOpen(false);
                }}
            >
                <div className="drawer-head">
                    <div>
                        <span className="eyebrow dark">YOUR ESSENTIALS</span>
                        <h2 id="cart-title">
                            {punchout ? "Procurement cart" : "My cart"}{" "}
                            <small>({count})</small>
                        </h2>
                    </div>
                    <button
                        className="icon-button"
                        aria-label="Close cart"
                        onClick={() => setCartOpen(false)}
                    >
                        <X />
                    </button>
                </div>

                {punchout && (
                    <p className="notice">
                        Shopping for {punchout.buyer}. Your cart will return for
                        approval.
                    </p>
                )}

                <p className="cart-save-status" role="status">
                    {!ready
                        ? "Loading cart..."
                        : cartSaving
                          ? "Saving cart..."
                          : account
                            ? "Saved to your account"
                            : punchout
                              ? "Kept separate for your purchasing session"
                              : "Guest cart in this browser"}
                </p>
                {(cartError || error) && (
                    <p className="error" role="alert">
                        {cartError || error}
                        {!ready && (
                            <button
                                className="button navy"
                                onClick={() => window.location.reload()}
                            >
                                Refresh cart
                            </button>
                        )}
                    </p>
                )}
                {pendingGuest && (
                    <section className="notice">
                        <strong>
                            You have {pendingGuest.items.length} guest-cart
                            items in this browser.
                        </strong>
                        <p>
                            Merge them into your account cart, keeping the
                            higher quantity for matching items, or discard the
                            guest items.
                        </p>
                        <div className="cart-merge-actions">
                            <button
                                className="button navy"
                                disabled={busy || cartSaving || !ready}
                                onClick={() => void mergeGuest()}
                            >
                                Merge guest cart
                            </button>
                            <button
                                className="button navy"
                                disabled={busy || cartSaving || !ready}
                                onClick={discardGuest}
                            >
                                Discard guest items
                            </button>
                        </div>
                    </section>
                )}
                {result && (
                    <p className="success" role="status">
                        {result}
                    </p>
                )}

                <div className="cart-content">
                    {cart.length === 0 ? (
                        <div className="empty-state">
                            <ShoppingBag size={37} />

                            <h3>Your next essentials start here.</h3>
                            <p>Add a few things to get your workday ready.</p>

                            <button
                                className="button navy"
                                onClick={() => setCartOpen(false)}
                            >
                                Keep exploring
                            </button>
                        </div>
                    ) : cartLookupMessage ? (
                        <p className="empty-state" role="status">
                            {cartLookupMessage}
                        </p>
                    ) : (
                        cart.map((line) => {
                            const p = cartProducts.find(
                                (p) => p.id === line.id,
                            );
                            if (!p)
                                return (
                                    <div className="cart-line" key={line.id}>
                                        <div className="cart-item-info">
                                            <strong>Unavailable item</strong>
                                            <p>
                                                {line.id} / quantity{" "}
                                                {line.quantity}
                                            </p>
                                            <p>
                                                Remove this item before checking
                                                out.
                                            </p>
                                            <button
                                                className="button navy"
                                                disabled={
                                                    busy || cartSaving || !ready
                                                }
                                                onClick={() =>
                                                    void setCart((items) =>
                                                        items.filter(
                                                            (item) =>
                                                                item.id !==
                                                                line.id,
                                                        ),
                                                    )
                                                }
                                            >
                                                Remove unavailable item
                                            </button>
                                        </div>
                                    </div>
                                );

                            return (
                                <div className="cart-line" key={p.id}>
                                    <div className="cart-art">
                                        <ProductArt
                                            kind={p.art}
                                            color={p.color}
                                        />
                                    </div>

                                    <div className="cart-item-info">
                                        <strong>{p.name}</strong>
                                        <small>
                                            <SupplierBrand name={p.supplier} />{" "}
                                            · {p.sku}
                                        </small>

                                        <div className="quantity">
                                            <button
                                                disabled={
                                                    busy || cartSaving || !ready
                                                }
                                                aria-label={`Decrease ${p.name} quantity`}
                                                onClick={() =>
                                                    setCart((c) =>
                                                        c
                                                            .map((l) =>
                                                                l.id === p.id
                                                                    ? {
                                                                          ...l,
                                                                          quantity:
                                                                              l.quantity -
                                                                              1,
                                                                      }
                                                                    : l,
                                                            )
                                                            .filter(
                                                                (l) =>
                                                                    l.quantity >
                                                                    0,
                                                            ),
                                                    )
                                                }
                                            >
                                                <Minus size={13} />
                                            </button>

                                            <span>{line.quantity}</span>
                                            <button
                                                disabled={
                                                    busy || cartSaving || !ready
                                                }
                                                aria-label={`Increase ${p.name} quantity`}
                                                onClick={() => add(p.id)}
                                            >
                                                <Plus size={13} />
                                            </button>
                                        </div>
                                    </div>

                                    <div className="cart-line-end">
                                        <strong>
                                            {money(
                                                Math.round(p.price * 100) *
                                                    line.quantity,
                                            )}
                                        </strong>
                                        <button
                                            className="icon-button"
                                            disabled={
                                                busy || cartSaving || !ready
                                            }
                                            aria-label={`Remove ${p.name}`}
                                            onClick={() =>
                                                setCart((c) =>
                                                    c.filter(
                                                        (l) => l.id !== p.id,
                                                    ),
                                                )
                                            }
                                        >
                                            <Trash2 size={16} />
                                        </button>
                                    </div>
                                </div>
                            );
                        })
                    )}
                </div>

                {cart.length > 0 && (
                    <div className="drawer-bottom">
                        <div className="subtotal">
                            <span>Subtotal</span>
                            <strong>
                                {subtotal === null
                                    ? "Review unavailable items"
                                    : money(subtotal)}
                            </strong>
                        </div>

                        <p>
                            USD · Tax and shipping are not calculated in this
                            preview.
                        </p>

                        {checkout && mode === "demo" && (
                            <div className="notice">
                                <strong>Try the checkout flow</strong>
                                <p>
                                    This demonstration validates the cart and
                                    calculates sample totals. It does not take
                                    payment, save an order or submit to
                                    suppliers.
                                </p>
                            </div>
                        )}

                        <button
                            className="button gold full"
                            disabled={
                                busy ||
                                cartSaving ||
                                !ready ||
                                subtotal === null
                            }
                            onClick={() =>
                                addressCheckout
                                    ? router.push(
                                          pricingHref(
                                              "/checkout",
                                              organization,
                                          ),
                                      )
                                    : punchout || checkout || mode === "live"
                                      ? submit()
                                      : setCheckout(true)
                            }
                        >
                            {busy
                                ? "Processing…"
                                : punchout
                                  ? "Return cart for approval"
                                  : addressCheckout
                                    ? "Continue to checkout review"
                                    : checkout
                                      ? "Complete demo checkout"
                                      : mode === "demo"
                                        ? "Continue to demo checkout"
                                        : "Verify cart pricing"}
                        </button>

                        {checkout && (
                            <button
                                className="text-button full"
                                onClick={() => setCheckout(false)}
                            >
                                Back to cart
                            </button>
                        )}
                    </div>
                )}
            </dialog>

            <dialog
                ref={detail}
                className="detail-dialog"
                aria-labelledby="product-title"
                onCancel={() => setSelected(null)}
            >
                {selected && (
                    <>
                        <button
                            className="detail-close icon-button"
                            aria-label="Close product details"
                            onClick={() => setSelected(null)}
                        >
                            <X />
                        </button>

                        <div className="detail-art">
                            <ProductArt
                                kind={selected.art}
                                color={selected.color}
                            />
                        </div>

                        <div className="detail-copy">
                            <span className="eyebrow dark">
                                <SupplierBrand name={selected.supplier} /> /{" "}
                                {selected.category}
                            </span>

                            <h2 id="product-title">{selected.name}</h2>
                            <p>{selected.description}</p>

                            <small>{selected.sku}</small>

                            <p className="detail-price">
                                {money(Math.round(selected.price * 100))}
                                <small> / {selected.unit}</small>
                            </p>

                            <button
                                className="button gold full"
                                disabled={busy || cartSaving || !ready}
                                onClick={() => {
                                    add(selected.id);
                                    setSelected(null);
                                    setCartOpen(true);
                                }}
                            >
                                Add to cart
                            </button>
                        </div>
                    </>
                )}
            </dialog>
        </>
    );
}
