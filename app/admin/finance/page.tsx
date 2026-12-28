import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { currentAccount } from "@/lib/auth/session";
import { AccessDenied, can } from "@/lib/auth/permissions";
import { orderStatusLabels, orderTimeZone } from "@/lib/account-orders";
import { financeExceptionLabels, readFinance } from "@/lib/finance";
import {
    financeFilters,
    FinanceFilterError,
    financeHref,
    financePath,
    type FinanceFilters,
    type FinanceParams,
} from "@/lib/finance-filters";
import { displayUsd } from "@/lib/reporting";
import { sandboxOrdersEnabled } from "@/lib/sandbox-orders";
import WorkspaceFrame from "../workspace-frame";
import CsvDownload from "./csv-download";

export const metadata = { title: "Finance | Aviate Supply" };
export const dynamic = "force-dynamic";
type Finance = Awaited<ReturnType<typeof readFinance>>;
type Overview = Finance["summary"];

const orderDate = new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: orderTimeZone,
});
const dayLabel = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
});
const monthLabel = new Intl.DateTimeFormat("en-US", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
});
const count = (value: string | number) => BigInt(value).toLocaleString("en-US");
const contextNames = {
    organization: "Organization orders",
    unassigned: "Orders without an organization",
};

function delta(value: string | number | null, prior: string | number | null) {
    if (prior === null || value === null) return "No comparable average";
    const previous = BigInt(prior);
    const difference = BigInt(value) - previous;
    if (difference === 0n) return "No change";
    if (previous === 0n) return "No activity in the prior period";
    const tenths =
        ((difference < 0n ? -difference : difference) * 1000n + previous / 2n) /
        previous;
    return `${difference < 0n ? "−" : "+"}${(tenths / 10n).toLocaleString("en-US")}.${tenths % 10n}%`;
}

function FilterForm({
    filters,
    organizations = [],
}: {
    filters: FinanceFilters;
    organizations?: Finance["organizations"];
}) {
    return (
        <form action={financePath} method="get" className="finance-filters">
            <label>
                From (Pacific)
                <input
                    name="from"
                    type="date"
                    defaultValue={filters.from}
                    required
                />
            </label>
            <label>
                To (Pacific)
                <input
                    name="to"
                    type="date"
                    defaultValue={filters.to}
                    required
                />
            </label>
            <label>
                Supplier
                <select name="supplier" defaultValue={filters.supplier}>
                    <option value="all">All suppliers</option>
                    <option>Grainger</option>
                    <option>Staples</option>
                </select>
            </label>
            <label>
                Buying context
                <select
                    name="context"
                    defaultValue={filters.organizationId ?? filters.context}
                >
                    <option value="all">All orders</option>
                    <option value="organization">Organization orders</option>
                    <option value="unassigned">Without an organization</option>
                    {organizations.length > 0 && (
                        <optgroup label="Specific organizations">
                            {organizations.map(({ id, name, duplicate }) => (
                                <option key={id} value={id}>
                                    {duplicate ? `${name} (${id})` : name}
                                </option>
                            ))}
                        </optgroup>
                    )}
                </select>
            </label>
            <label>
                Order ledger
                <select name="view" defaultValue={filters.view}>
                    <option value="all">All statuses</option>
                    <option value="exceptions">Exceptions only</option>
                </select>
            </label>
            <button className="button navy">Apply filters</button>
            <Link className="purchasing-link" href={financePath}>
                Reset filters
            </Link>
        </form>
    );
}

function Metrics({
    summary,
    filters,
}: {
    summary: Overview;
    filters: FinanceFilters;
}) {
    const segments = [
        ["Merchandise subtotal", "merchandiseCents", displayUsd],
        ["Placed orders", "orders", count],
        ["Units ordered", "units", count],
        ["Average order subtotal", "averageCents", displayUsd],
    ] as const;
    return (
        <section aria-labelledby="finance-metrics">
            <h2 id="finance-metrics">eCommerce activity</h2>
            <p className="finance-muted">
                Compared with {filters.previousFrom} through{" "}
                {filters.previousTo} PT.
            </p>
            <dl className="finance-metrics">
                {segments.map(([label, key, format]) => {
                    const value = summary.current[key];
                    const before = summary.previous[key];
                    return (
                        <div key={key}>
                            <dt>{label}</dt>
                            <dd>
                                {value === null ? "—" : format(String(value))}
                            </dd>
                            <p>
                                {before === null
                                    ? "Prior period —"
                                    : `Prior period ${format(String(before))}`}{" "}
                                · {delta(value, before)}
                            </p>
                        </div>
                    );
                })}
            </dl>
            <ul
                className="finance-status-counts"
                aria-label="Order and exception counts"
            >
                <li>
                    <strong>{count(summary.pending)}</strong> pending approval
                </li>
                <li>
                    <strong>{count(summary.cancelled)}</strong> cancelled
                </li>
                <li>
                    <Link
                        href={financeHref(
                            { ...filters, view: "exceptions" },
                            { page: 1 },
                        )}
                    >
                        <strong>{count(summary.exceptions)}</strong>{" "}
                        {summary.exceptions === 1
                            ? "order with exceptions"
                            : "orders with exceptions"}
                    </Link>
                </li>
            </ul>
        </section>
    );
}

function Trend({
    filters,
    summary,
}: {
    filters: FinanceFilters;
    summary: Overview;
}) {
    const max = summary.trend.reduce((peak, { merchandiseCents }) => {
        const amount = BigInt(merchandiseCents);
        return amount > peak ? amount : peak;
    }, 0n);
    const label = (day: string) =>
        (filters.interval === "day" ? dayLabel : monthLabel).format(
            new Date(day + "T00:00:00Z"),
        );
    return (
        <section
            className="account-card finance-panel"
            aria-labelledby="merchandise-trend"
        >
            <h2 id="merchandise-trend">Merchandise trend</h2>
            <p>
                {filters.interval === "day" ? "Daily" : "Monthly"} subtotal for
                placed orders, Pacific Time.
            </p>
            {max > 0 ? (
                <div aria-hidden="true" className="finance-trend">
                    <div className="finance-trend-scale">
                        <span>{displayUsd(max.toString())}</span>
                        <span>$0</span>
                    </div>
                    <div className="finance-bars">
                        {summary.trend.map(({ date, merchandiseCents }) => {
                            const amount = BigInt(merchandiseCents);
                            const height =
                                amount > 0
                                    ? Math.max(
                                          2,
                                          Number((amount * 1000n) / max) / 10,
                                      )
                                    : 0;
                            return (
                                <div
                                    key={date}
                                    className="finance-bar-track"
                                    title={`${label(date)} · ${displayUsd(merchandiseCents)}`}
                                >
                                    <span style={{ height: `${height}%` }} />
                                </div>
                            );
                        })}
                    </div>
                    <div className="finance-trend-dates">
                        <span>{label(summary.trend[0].date)}</span>
                        <span>{label(summary.trend.at(-1)!.date)}</span>
                    </div>
                </div>
            ) : (
                <p>No merchandise subtotal in this period.</p>
            )}
            {summary.current.orders > 0 && (
                <details>
                    <summary>View trend data</summary>
                    <div className="workspace-table">
                        <table>
                            <caption>
                                Merchandise and orders by {filters.interval}
                            </caption>
                            <thead>
                                <tr>
                                    <th scope="col">Period</th>
                                    <th scope="col">Orders</th>
                                    <th scope="col">Merchandise subtotal</th>
                                </tr>
                            </thead>
                            <tbody>
                                {summary.trend.map((row) => (
                                    <tr key={row.date}>
                                        <th scope="row">{label(row.date)}</th>
                                        <td>{count(row.orders)}</td>
                                        <td>
                                            {displayUsd(row.merchandiseCents)}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </details>
            )}
        </section>
    );
}

function Breakdowns({
    summary,
    products,
    download,
}: {
    summary: Overview;
    products: Finance["products"];
    download?: string;
}) {
    return (
        <>
            <div className="finance-breakdowns">
                <section className="account-card finance-panel">
                    <h2>By supplier</h2>
                    {summary.suppliers.length ? (
                        <div className="workspace-table">
                            <table>
                                <caption>
                                    Supplier merchandise and volume
                                </caption>
                                <thead>
                                    <tr>
                                        <th scope="col">Supplier</th>
                                        <th scope="col">Orders</th>
                                        <th scope="col">Units</th>
                                        <th scope="col">Subtotal</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {summary.suppliers.map((row) => (
                                        <tr key={row.supplier}>
                                            <th scope="row">{row.supplier}</th>
                                            <td>{count(row.orders)}</td>
                                            <td>{count(row.units)}</td>
                                            <td>
                                                {displayUsd(
                                                    row.merchandiseCents,
                                                )}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    ) : (
                        <p>No supplier activity in this period.</p>
                    )}
                </section>
                <section className="account-card finance-panel">
                    <h2>By buying context</h2>
                    {summary.contexts.length ? (
                        <div className="workspace-table">
                            <table>
                                <caption>
                                    Order activity by buying context
                                </caption>
                                <thead>
                                    <tr>
                                        <th scope="col">Context</th>
                                        <th scope="col">Orders</th>
                                        <th scope="col">Subtotal</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {summary.contexts.map((row) => (
                                        <tr key={row.context}>
                                            <th scope="row">
                                                {contextNames[row.context]}
                                            </th>
                                            <td>{count(row.orders)}</td>
                                            <td>
                                                {displayUsd(
                                                    row.merchandiseCents,
                                                )}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    ) : (
                        <p>No buying activity in this period.</p>
                    )}
                </section>
            </div>
            <section className="account-card finance-panel">
                <div className="finance-section-heading">
                    <h2>Top products</h2>
                    {download && (
                        <CsvDownload href={download}>
                            Download product CSV
                        </CsvDownload>
                    )}
                </div>
                {products.length ? (
                    <div className="workspace-table">
                        <table>
                            <caption>
                                Top 10 supplier SKUs by merchandise subtotal
                            </caption>
                            <thead>
                                <tr>
                                    <th scope="col">Product</th>
                                    <th scope="col">Supplier</th>
                                    <th scope="col">Orders</th>
                                    <th scope="col">Units</th>
                                    <th scope="col">Subtotal</th>
                                </tr>
                            </thead>
                            <tbody>
                                {products.map((row) => (
                                    <tr
                                        key={JSON.stringify([
                                            row.supplier,
                                            row.sku,
                                        ])}
                                    >
                                        <th scope="row">
                                            {row.name}
                                            <br />
                                            <small>{row.sku}</small>
                                        </th>
                                        <td>{row.supplier}</td>
                                        <td>{count(row.orders)}</td>
                                        <td>{count(row.units)}</td>
                                        <td>
                                            {displayUsd(row.merchandiseCents)}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                ) : (
                    <p>No ordered products in this period.</p>
                )}
            </section>
        </>
    );
}

function Ledger({
    finance,
    filters,
    download,
    showOrderLink,
}: {
    finance: Finance;
    filters: FinanceFilters;
    download?: string;
    showOrderLink: boolean;
}) {
    return (
        <section className="account-card finance-panel" id="finance-orders">
            <div className="finance-section-heading">
                <h2>Order ledger</h2>
                {download && (
                    <CsvDownload href={download}>
                        Download order CSV
                    </CsvDownload>
                )}
            </div>
            <p>
                {filters.view === "exceptions"
                    ? "Showing order exceptions."
                    : "Showing all order statuses."}{" "}
                The recorded order subtotal and all lines subtotal cover the
                whole order.
            </p>
            {finance.orders.length ? (
                <div
                    className="workspace-table"
                    role="region"
                    aria-label="Scrollable order ledger"
                    tabIndex={0}
                >
                    <table>
                        <caption>Sandbox order amounts and exceptions</caption>
                        <thead>
                            <tr>
                                <th scope="col">Order</th>
                                <th scope="col">Placed (PT)</th>
                                <th scope="col">Buying organization</th>
                                <th scope="col">Status</th>
                                <th scope="col">Recorded subtotal</th>
                                <th scope="col">All lines subtotal</th>
                                {filters.supplier !== "all" && (
                                    <th scope="col">
                                        {filters.supplier} subtotal
                                    </th>
                                )}
                                <th scope="col">Exceptions</th>
                            </tr>
                        </thead>
                        <tbody>
                            {finance.orders.map((order) => {
                                const warnings = financeExceptionLabels(order);
                                return (
                                    <tr key={order.id}>
                                        <th
                                            scope="row"
                                            className="finance-order-id"
                                        >
                                            {showOrderLink &&
                                            order.hasWorkspaceDetail ? (
                                                <Link
                                                    href={`/admin/sandbox-orders/${order.id}`}
                                                >
                                                    {order.id}
                                                </Link>
                                            ) : (
                                                order.id
                                            )}
                                        </th>
                                        <td>
                                            <time
                                                dateTime={order.createdAt.toISOString()}
                                            >
                                                {orderDate.format(
                                                    order.createdAt,
                                                )}
                                            </time>
                                        </td>
                                        <td>{order.organization ?? "—"}</td>
                                        <td>
                                            {orderStatusLabels[order.status]}
                                        </td>
                                        <td>
                                            {displayUsd(order.subtotalCents)}
                                        </td>
                                        <td>{displayUsd(order.lineCents)}</td>
                                        {filters.supplier !== "all" && (
                                            <td>
                                                {displayUsd(order.scopedCents)}
                                            </td>
                                        )}
                                        <td>
                                            {warnings.length
                                                ? warnings.join(" · ")
                                                : "—"}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            ) : (
                <p>No orders match these filters on this page.</p>
            )}
            {(filters.page > 1 || finance.hasNext) && (
                <nav
                    className="shopping-links"
                    aria-label="Finance ledger pages"
                >
                    {filters.page > 1 && (
                        <Link
                            href={financeHref(filters, {
                                page: filters.page - 1,
                            })}
                        >
                            Previous page
                        </Link>
                    )}
                    <span>Page {filters.page}</span>
                    {finance.hasNext && (
                        <Link
                            href={financeHref(filters, {
                                page: filters.page + 1,
                            })}
                        >
                            Next page
                        </Link>
                    )}
                </nav>
            )}
        </section>
    );
}

export default async function FinancePage({
    searchParams,
}: {
    searchParams: Promise<FinanceParams>;
}) {
    const session = await currentAccount();
    if (!session) redirect("/sign-in?returnTo=%2Fadmin%2Ffinance");
    if (!can(session, "finance:read")) notFound();
    let filters: FinanceFilters;
    let invalid = "";
    try {
        filters = financeFilters(await searchParams);
    } catch (error) {
        if (!(error instanceof FinanceFilterError)) throw error;
        invalid = error.message;
        filters = financeFilters({});
    }
    let data;
    if (!invalid) {
        try {
            data = await readFinance(session, filters);
        } catch (error) {
            if (error instanceof AccessDenied) notFound();
            if (!(error instanceof FinanceFilterError)) throw error;
            invalid = error.message;
            filters = { ...filters, organizationId: null };
        }
    }
    const exportAllowed = can(session, "finance:export");
    return (
        <WorkspaceFrame session={session} currentPath={financePath}>
            <div className="finance-workspace">
                <section className="account-intro">
                    <h1>Finance</h1>
                    {can(session, "analytics:read") && (
                        <p>
                            <Link
                                className="purchasing-link"
                                href="/admin/analytics"
                            >
                                Open analytics
                            </Link>
                        </p>
                    )}
                    <p>
                        eCommerce reporting for recorded sandbox orders in USD.
                        Placed-order metrics use saved line prices and exclude
                        pending and cancelled orders.
                    </p>
                </section>
                <FilterForm
                    filters={filters}
                    organizations={data?.organizations}
                />
                {invalid && (
                    <p role="alert" className="error">
                        {invalid}
                    </p>
                )}
                {data && (
                    <>
                        <Metrics summary={data.summary} filters={filters} />
                        <Trend summary={data.summary} filters={filters} />
                        <Breakdowns
                            summary={data.summary}
                            products={data.products}
                            download={
                                exportAllowed
                                    ? financeHref(filters, {
                                          report: "products",
                                      })
                                    : undefined
                            }
                        />
                        <Ledger
                            finance={data}
                            filters={filters}
                            download={
                                exportAllowed
                                    ? financeHref(filters, { report: "orders" })
                                    : undefined
                            }
                            showOrderLink={
                                sandboxOrdersEnabled() &&
                                can(session, "sandbox-orders:read")
                            }
                        />
                        <p className="finance-muted">
                            Payment captures, refunds, tax, freight, and margin
                            will be available when their source systems are
                            connected.
                        </p>
                    </>
                )}
            </div>
        </WorkspaceFrame>
    );
}
