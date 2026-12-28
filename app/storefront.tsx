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
import {
    availabilityLabels,
    canPurchase,
    categories,
    money,
    nextQuantity,
    quantityRule,
    type Product,
} from "@/lib/products";
import { cartIssues } from "@/lib/cart";
import { addShoppingLines } from "@/lib/quick-order";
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
import { ProductVisual } from "./catalog/product-content";
import ProductComparison from "./catalog/product-comparison";
import HeaderNavigation, { type NavigationLink } from "./header-navigation";

export default function Storefront({
    catalog,
    filters,
    organizations,
    sandboxCheckout,
    openCart,
    staffLinks,
}: {
    catalog: CatalogPage;
    filters: CatalogFilters;
    organizations: { id: string; name: string }[];
    sandboxCheckout: boolean;
    openCart: boolean;
    staffLinks: NavigationLink[];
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
    const [compare, setCompare] = useState<Product[]>([]);
    const [cartStatus, setCartStatus] = useState("");
    const [drawerStatus, setDrawerStatus] = useState("");
    const [checkout, setCheckout] = useState(false);
    const [result, setResult] = useState("");
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const drawer = useRef<HTMLDialogElement>(null);
    const detail = useRef<HTMLDialogElement>(null);
    const cartButton = useRef<HTMLButtonElement>(null);
    const closeCartButton = useRef<HTMLButtonElement>(null);
    const lastCartFocus = useRef<HTMLElement>(null);
    useEffect(() => {
        if (cartOpen) drawer.current?.showModal();
        else drawer.current?.close();
    }, [cartOpen]);
    useEffect(() => {
        if (selected) detail.current?.showModal();
        else detail.current?.close();
    }, [selected]);
    useEffect(() => {
        const active = document.activeElement;
        const last = lastCartFocus.current;
        if (!cartOpen || cartSaving || !last || active !== document.body)
            return;
        if (last.isConnected && !last.matches(":disabled")) last.focus();
        else closeCartButton.current?.focus();
    }, [cart, cartOpen, cartSaving]);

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
    const cartCount = `${count} ${count === 1 ? "item" : "items"} in your cart.`;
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
        : cartIssues(cart, cartProducts).length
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

    async function add(product: Product) {
        if (busy || cartSaving || !ready) return false;
        setResult("");
        setError("");
        try {
            const current =
                cart.find(({ id }) => id === product.id)?.quantity ?? 0;
            const added = await setCart(
                addShoppingLines(cart, [
                    {
                        product,
                        quantity: nextQuantity(product, current) - current,
                    },
                ]),
            );
            if (added) setCartStatus(`Added ${product.name} to your cart.`);
            return added;
        } catch (problem) {
            setError(
                problem instanceof Error
                    ? problem.message
                    : "Unable to add this product.",
            );
            return false;
        }
    }

    async function removeLine(id: string, name: string, saveForLater = false) {
        setDrawerStatus("");
        const removed = await setCart(
            (items) => items.filter((item) => item.id !== id),
            saveForLater ? id : undefined,
        );
        if (removed)
            setDrawerStatus(
                saveForLater ? `Saved ${name} for later.` : `Removed ${name}.`,
            );
    }

    function decrease(product: Product, current: number) {
        const multiple = product.orderMultiple ?? 1;
        const quantity = Math.floor((current - 1) / multiple) * multiple;
        setDrawerStatus("");
        if (quantity < nextQuantity(product)) {
            void removeLine(product.id, product.name);
            return;
        }
        void setCart((items) =>
            items.map((line) =>
                line.id === product.id ? { ...line, quantity } : line,
            ),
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
        navigate({ category: next, subcategory: undefined });
        document
            .getElementById("catalog")
            ?.scrollIntoView({ behavior: "smooth" });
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
                        ref={cartButton}
                        onClick={() => setCartOpen(true)}
                        aria-label={`Open cart, ${count} items`}
                    >
                        <ShoppingBag size={23} />
                        <span>My cart</span>
                        <b>{count}</b>
                    </button>

                    <AccountLink />
                    <ThemeToggle />

                    <HeaderNavigation
                        staff={staffLinks}
                        links={[
                            {
                                href: catalogHref({
                                    ...filters,
                                    category: allCategories,
                                    subcategory: undefined,
                                }),
                                label: "Shop all categories",
                            },
                            {
                                href: pricingHref("/catalog", organization),
                                label: "Categories & brands",
                            },
                            {
                                href: pricingHref("/quick-order", organization),
                                label: "Quick order",
                            },
                            ...(mode === "demo"
                                ? categories.map((category) => ({
                                      href: catalogHref({
                                          ...filters,
                                          category,
                                          subcategory: undefined,
                                      }),
                                      label: category,
                                  }))
                                : []),
                            {
                                href: "/procurement",
                                label: "For your organization",
                            },
                            { href: "/account", label: "Your account" },
                        ]}
                    />
                </div>

                <nav className="wrap nav" aria-label="Shop navigation">
                    <button className="all-categories" onClick={() => browse()}>
                        <Menu size={17} /> Shop all categories{" "}
                        <ChevronDown size={15} />
                    </button>
                    <Link href={pricingHref("/catalog", organization)}>
                        Categories &amp; brands
                    </Link>
                    <Link href={pricingHref("/quick-order", organization)}>
                        Quick order
                    </Link>
                    {mode === "demo" && (
                        <>
                            <button onClick={() => browse("Safety & PPE")}>
                                Safety & PPE
                            </button>

                            <button onClick={() => browse("Tools & equipment")}>
                                Tools & equipment
                            </button>

                            <button onClick={() => browse("Office supplies")}>
                                Office essentials
                            </button>

                            <button
                                onClick={() => browse("Janitorial & facility")}
                            >
                                Facility supplies
                            </button>
                        </>
                    )}

                    <Link href="/procurement" className="nav-business">
                        <Building2 size={16} /> For your organization
                    </Link>
                </nav>
            </header>

            <main id="main">
                <span className="sr-only" role="status">
                    {!cartOpen && !selected && cartStatus
                        ? `${cartStatus} ${cartCount}`
                        : ""}
                </span>
                {!cartOpen && (error || cartError) && (
                    <p className="wrap" role="alert">
                        {error || cartError}
                    </p>
                )}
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

                {mode === "demo" && (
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
                                        <span
                                            className={`category-icon cat-${i}`}
                                        >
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
                )}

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
                                {filters.brand ||
                                    filters.subcategory ||
                                    (category === allCategories &&
                                    supplier !== allSuppliers
                                        ? supplier
                                        : category === "All essentials"
                                          ? "Small essentials. Big difference."
                                          : category)}
                            </h2>
                        </div>

                        <span className="demo-tag">
                            {mode === "demo"
                                ? "Sample catalog · illustrative prices"
                                : "Public catalog"}
                        </span>
                    </div>

                    <div className="catalog-toolbar">
                        {mode === "demo" && (
                            <div className="filter-tabs">
                                <button
                                    className={
                                        category === "All essentials"
                                            ? "selected"
                                            : ""
                                    }
                                    onClick={() =>
                                        navigate({
                                            category: allCategories,
                                            subcategory: undefined,
                                        })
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
                                        navigate({
                                            category: "Safety & PPE",
                                            subcategory: undefined,
                                        })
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
                                        navigate({
                                            category: "Office supplies",
                                            subcategory: undefined,
                                        })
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
                                        navigate({
                                            category: "Tools & equipment",
                                            subcategory: undefined,
                                        })
                                    }
                                >
                                    Tools
                                </button>
                            </div>
                        )}

                        <div className="selects">
                            {mode === "live" && (
                                <label>
                                    <select
                                        aria-label="Availability"
                                        value={filters.availability ?? ""}
                                        onChange={(event) =>
                                            navigate({
                                                availability: (event.target
                                                    .value ||
                                                    undefined) as CatalogFilters["availability"],
                                            })
                                        }
                                    >
                                        <option value="">
                                            All availability
                                        </option>
                                        {Object.entries(availabilityLabels).map(
                                            ([value, label]) => (
                                                <option
                                                    key={value}
                                                    value={value}
                                                >
                                                    {label}
                                                </option>
                                            ),
                                        )}
                                    </select>
                                </label>
                            )}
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
                    {(filters.brand || filters.subcategory) && (
                        <button
                            className="text-button"
                            onClick={() =>
                                navigate({
                                    brand: undefined,
                                    subcategory: undefined,
                                })
                            }
                        >
                            Clear brand and subcategory filters
                        </button>
                    )}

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
                    {compare.length > 0 && (
                        <ProductComparison
                            products={compare}
                            organization={organization}
                            remove={(id) =>
                                setCompare(compare.filter((p) => p.id !== id))
                            }
                        />
                    )}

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

                                    <ProductVisual product={p} decorative />

                                    <span className="view-detail">
                                        View details
                                    </span>
                                </button>

                                <div className="product-info">
                                    <span className="product-brand">
                                        {p.brand}
                                    </span>

                                    <Link
                                        className="product-title"
                                        href={pricingHref(
                                            `/catalog/${encodeURIComponent(p.id)}`,
                                            organization,
                                        )}
                                    >
                                        {p.name}
                                    </Link>

                                    <span className="product-sku">{p.sku}</span>
                                    {p.partNumber && (
                                        <span className="product-sku">
                                            Part {p.partNumber}
                                        </span>
                                    )}
                                    {p.availability && (
                                        <small>
                                            {availabilityLabels[p.availability]}
                                        </small>
                                    )}
                                    <div className="product-bottom">
                                        <span className="price">
                                            {money(Math.round(p.price * 100))}
                                            <small>/ {p.unit}</small>
                                            {p.packSize && (
                                                <small>
                                                    {" "}
                                                    · {p.packSize} per {p.unit}
                                                </small>
                                            )}
                                        </span>

                                        <button
                                            className="add-button"
                                            disabled={
                                                busy ||
                                                cartSaving ||
                                                !ready ||
                                                !canPurchase(p) ||
                                                nextQuantity(
                                                    p,
                                                    cart.find(
                                                        ({ id }) => id === p.id,
                                                    )?.quantity,
                                                ) > 999
                                            }
                                            onClick={() => void add(p)}
                                            aria-label={`Add ${p.name} to cart`}
                                        >
                                            {cart.some((l) => l.id === p.id) ? (
                                                <Check size={18} />
                                            ) : (
                                                <Plus size={20} />
                                            )}
                                        </button>
                                    </div>
                                    <button
                                        className="text-button compare-button"
                                        aria-pressed={compare.some(
                                            ({ id }) => id === p.id,
                                        )}
                                        disabled={
                                            compare.length === 4 &&
                                            !compare.some(
                                                ({ id }) => id === p.id,
                                            )
                                        }
                                        aria-label={`Compare ${p.name}`}
                                        onClick={() =>
                                            setCompare(
                                                compare.some(
                                                    ({ id }) => id === p.id,
                                                )
                                                    ? compare.filter(
                                                          ({ id }) =>
                                                              id !== p.id,
                                                      )
                                                    : [...compare, p],
                                            )
                                        }
                                    >
                                        Compare
                                    </button>
                                </div>
                            </article>
                        ))}
                    </div>

                    {!visible.length && (
                        <div className="empty-state">
                            <Search size={30} />

                            <h3>No products found</h3>
                            <p>
                                Check the SKU or part number, try fewer
                                keywords, or browse the catalog.
                            </p>
                            {query && (
                                <button
                                    className="text-button"
                                    onClick={() =>
                                        navigate({
                                            category: allCategories,
                                            brand: undefined,
                                            subcategory: undefined,
                                            supplier: allSuppliers,
                                            availability: undefined,
                                        })
                                    }
                                >
                                    Search all categories and suppliers for “
                                    {query}”
                                </button>
                            )}
                            <Link href={pricingHref("/catalog", organization)}>
                                Browse categories and brands
                            </Link>

                            <button
                                className="button navy"
                                onClick={() =>
                                    navigate({
                                        q: "",
                                        category: allCategories,
                                        supplier: allSuppliers,
                                        sort: "featured",
                                        brand: undefined,
                                        subcategory: undefined,
                                        availability: undefined,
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
                        <Link href={pricingHref("/catalog", organization)}>
                            Categories &amp; brands
                        </Link>
                        <Link href={pricingHref("/quick-order", organization)}>
                            Quick order
                        </Link>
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

            <dialog
                ref={drawer}
                className="cart-dialog"
                aria-labelledby="cart-title"
                onCancel={() => setCartOpen(false)}
                onClose={() => {
                    lastCartFocus.current = null;
                    setDrawerStatus("");
                    if (document.activeElement === document.body)
                        cartButton.current?.focus();
                }}
                onFocus={(event) => {
                    if (event.target instanceof HTMLElement)
                        lastCartFocus.current = event.target;
                }}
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
                        ref={closeCartButton}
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
                          : `${drawerStatus ? drawerStatus + " " : ""}${cartCount} ${account ? "Saved to your account." : punchout ? "Kept separate for your purchasing session." : "Guest cart in this browser."}`}
                </p>
                {account && (
                    <div className="cart-shopping-links shopping-links">
                        <Link
                            href={pricingHref(
                                "/account/shopping",
                                organization,
                            )}
                        >
                            Shopping list and quotes
                        </Link>
                        {cart.length > 0 && subtotal !== null && (
                            <Link
                                href={
                                    pricingHref(
                                        "/account/shopping",
                                        organization,
                                    ) + "#request-quote"
                                }
                            >
                                Request a quote
                            </Link>
                        )}
                    </div>
                )}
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
                                                    void removeLine(
                                                        line.id,
                                                        "unavailable item",
                                                    )
                                                }
                                            >
                                                Remove unavailable item
                                            </button>
                                            {account && (
                                                <button
                                                    className="text-button"
                                                    disabled={
                                                        busy ||
                                                        cartSaving ||
                                                        !ready
                                                    }
                                                    onClick={() =>
                                                        void removeLine(
                                                            line.id,
                                                            "unavailable item",
                                                            true,
                                                        )
                                                    }
                                                >
                                                    Save unavailable item for
                                                    later
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                );

                            return (
                                <div className="cart-line" key={p.id}>
                                    <div className="cart-art">
                                        <ProductVisual product={p} decorative />
                                    </div>

                                    <div className="cart-item-info">
                                        <strong>{p.name}</strong>
                                        <small>
                                            <SupplierBrand name={p.supplier} />{" "}
                                            · {p.sku}
                                        </small>

                                        {!canPurchase(p) && (
                                            <p>
                                                Unavailable ·{" "}
                                                <Link
                                                    href={pricingHref(
                                                        `/catalog/${encodeURIComponent(p.id)}`,
                                                        organization,
                                                    )}
                                                >
                                                    Check product and
                                                    alternatives
                                                </Link>
                                            </p>
                                        )}
                                        {canPurchase(p) &&
                                            cartIssues([line], [p]).length >
                                                0 && <p>{quantityRule(p)}</p>}
                                        {account && (
                                            <button
                                                className="text-button"
                                                aria-label={`Save ${p.name} for later`}
                                                disabled={
                                                    busy || cartSaving || !ready
                                                }
                                                onClick={() =>
                                                    void removeLine(
                                                        p.id,
                                                        p.name,
                                                        true,
                                                    )
                                                }
                                            >
                                                Save for later
                                            </button>
                                        )}
                                        <div className="quantity">
                                            <button
                                                disabled={
                                                    busy || cartSaving || !ready
                                                }
                                                aria-label={`Decrease ${p.name} quantity`}
                                                onClick={() =>
                                                    decrease(p, line.quantity)
                                                }
                                            >
                                                <Minus size={13} />
                                            </button>

                                            <span>{line.quantity}</span>
                                            <button
                                                disabled={
                                                    busy ||
                                                    cartSaving ||
                                                    !ready ||
                                                    !canPurchase(p) ||
                                                    nextQuantity(
                                                        p,
                                                        line.quantity,
                                                    ) > 999
                                                }
                                                aria-label={`Increase ${p.name} quantity`}
                                                onClick={() => {
                                                    setDrawerStatus("");
                                                    void add(p);
                                                }}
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
                                                void removeLine(p.id, p.name)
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
                            <ProductVisual product={selected} />
                        </div>

                        <div className="detail-copy">
                            <span className="eyebrow dark">
                                <SupplierBrand name={selected.supplier} /> /{" "}
                                {selected.category}
                            </span>

                            <h2 id="product-title">{selected.name}</h2>
                            <p>{selected.description}</p>

                            <small>{selected.sku}</small>
                            <p>
                                <Link
                                    href={pricingHref(
                                        `/catalog/${encodeURIComponent(selected.id)}`,
                                        organization,
                                    )}
                                >
                                    Full product details
                                </Link>
                            </p>

                            <p className="detail-price">
                                {money(Math.round(selected.price * 100))}
                                <small> / {selected.unit}</small>
                            </p>
                            {(cartError || error) && (
                                <p className="error" role="alert">
                                    {cartError || error}
                                </p>
                            )}

                            <button
                                className="button gold full"
                                disabled={
                                    busy ||
                                    cartSaving ||
                                    !ready ||
                                    !canPurchase(selected)
                                }
                                onClick={async () => {
                                    if (await add(selected)) {
                                        setSelected(null);
                                        setCartOpen(true);
                                    }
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
