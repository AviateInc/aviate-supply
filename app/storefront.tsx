"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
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
import ProductArt from "./product-art";
import ThemeToggle from "./theme-toggle";
import SupplierBrand from "./supplier-brand";
import AccountLink from "./account-link";
import useShoppingCart from "./use-shopping-cart";

export default function Storefront({
    products,
    mode,
}: {
    products: Product[];
    mode: "demo" | "live";
}) {
    const [query, setQuery] = useState("");
    const [category, setCategory] = useState("All essentials");
    const [supplier, setSupplier] = useState("All suppliers");
    const [sort, setSort] = useState("featured");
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
    } = useShoppingCart(products);
    const [cartOpen, setCartOpen] = useState(false);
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

    const visible = products
        .filter(
            (p) =>
                (category === "All essentials" || p.category === category) &&
                (supplier === "All suppliers" || p.supplier === supplier) &&
                `${p.name} ${p.sku} ${p.category} ${p.supplier}`
                    .toLowerCase()
                    .includes(query.toLowerCase()),
        )
        .sort((a, b) =>
            sort === "low"
                ? a.price - b.price
                : sort === "high"
                  ? b.price - a.price
                  : sort === "name"
                    ? a.name.localeCompare(b.name)
                    : 0,
        );
    const count = cart.reduce((s, l) => s + l.quantity, 0);
    const cartProducts = account?.products ?? products;
    const subtotal = account
        ? account.subtotalCents
        : cart.some(
                (line) => !products.some((product) => product.id === line.id),
            )
          ? null
          : cart.reduce(
                (s, l) =>
                    s +
                    Math.round(
                        (products.find((p) => p.id === l.id)?.price || 0) * 100,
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

    function browse(next = "All essentials") {
        setCategory(next);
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
            const response = await fetch(
                punchout ? "/api/punchout/return" : "/api/checkout",
                {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ items: cart }),
                },
            );

            const data = await response.json();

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
                        onSubmit={(e) => {
                            e.preventDefault();
                            browse();
                        }}
                    >
                        <Search size={20} />

                        <input
                            aria-label="Search products"
                            placeholder="Find products, supplies, and more…"
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                        />

                        <button type="submit">Search</button>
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

                <section id="catalog" className="catalog-section wrap">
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
                                onClick={() => setCategory("All essentials")}
                            >
                                All essentials
                            </button>

                            <button
                                className={
                                    category === "Safety & PPE"
                                        ? "selected"
                                        : ""
                                }
                                onClick={() => setCategory("Safety & PPE")}
                            >
                                Safety
                            </button>

                            <button
                                className={
                                    category === "Office supplies"
                                        ? "selected"
                                        : ""
                                }
                                onClick={() => setCategory("Office supplies")}
                            >
                                Office
                            </button>

                            <button
                                className={
                                    category === "Tools & equipment"
                                        ? "selected"
                                        : ""
                                }
                                onClick={() => setCategory("Tools & equipment")}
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
                                                setSupplier(name);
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
                                    onChange={(e) => setSort(e.target.value)}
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

                    <p className="results-count" aria-live="polite">
                        {visible.length} products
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
                                onClick={() => {
                                    setQuery("");
                                    setCategory("All essentials");
                                    setSupplier("All suppliers");
                                }}
                            >
                                Reset filters
                            </button>
                        </div>
                    )}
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

                        {checkout && (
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
                                punchout || checkout
                                    ? submit()
                                    : setCheckout(true)
                            }
                        >
                            {busy
                                ? "Processing…"
                                : punchout
                                  ? "Return cart for approval"
                                  : checkout
                                    ? "Complete demo checkout"
                                    : mode === "demo"
                                      ? "Continue to demo checkout"
                                      : "Continue to checkout"}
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
