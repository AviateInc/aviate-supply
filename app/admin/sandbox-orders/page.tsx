import Link from "next/link";
import { listSandboxOrders } from "@/lib/sandbox-order-workspace";
import { money } from "@/lib/products";
import WorkspaceFrame from "../workspace-frame";
import {
    sandboxDate,
    sandboxOrdersPath,
    sandboxOrdersSession,
} from "./workspace";

export const metadata = { title: "Sandbox orders | Aviate Supply" };
export const dynamic = "force-dynamic";

export default async function SandboxOrders({
    searchParams,
}: {
    searchParams: Promise<{ q?: string | string[]; page?: string | string[] }>;
}) {
    const session = await sandboxOrdersSession();
    const params = await searchParams;
    const search =
        typeof params.q === "string"
            ? params.q.replaceAll("\0", "").trim().slice(0, 100)
            : "";
    const { orders, page, hasNext } = await listSandboxOrders(
        session,
        search,
        typeof params.page === "string" ? Number(params.page) : 1,
    );

    return (
        <WorkspaceFrame session={session}>
            <section className="account-intro">
                <h1>Sandbox orders</h1>
                <p>Review demo orders and record simulated supplier updates.</p>
                <form
                    className="organization-form"
                    method="get"
                    action={sandboxOrdersPath}
                    role="search"
                >
                    <label>
                        Order ID, SKU, product or supplier
                        <input
                            type="search"
                            name="q"
                            defaultValue={search}
                            key={search}
                            maxLength={100}
                        />
                    </label>
                    <button className="button navy" type="submit">
                        Search orders
                    </button>
                    {search && (
                        <Link href={sandboxOrdersPath}>Clear search</Link>
                    )}
                </form>
            </section>
            {orders.length ? (
                <div className="workspace-table">
                    <table aria-label="Sandbox orders">
                        <thead>
                            <tr>
                                <th scope="col">Order ID</th>
                                <th scope="col">Created (UTC)</th>
                                <th scope="col">Subtotal</th>
                            </tr>
                        </thead>
                        <tbody>
                            {orders.map((order) => (
                                <tr key={order.id}>
                                    <th scope="row">
                                        <Link
                                            href={`${sandboxOrdersPath}/${order.id}`}
                                        >
                                            {order.id}
                                        </Link>
                                    </th>
                                    <td>
                                        <time
                                            dateTime={order.created_at.toISOString()}
                                        >
                                            {sandboxDate.format(
                                                order.created_at,
                                            )}
                                        </time>
                                    </td>
                                    <td>
                                        {money(Number(order.subtotal_cents))}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : (
                <section className="account-card">
                    <h2>
                        {search || page > 1
                            ? "No orders match this page"
                            : "No sandbox orders yet"}
                    </h2>
                    <p>
                        {search
                            ? "Try a different order ID, SKU, product or supplier."
                            : page === 1
                              ? "Demo orders appear here after they are submitted."
                              : "Use the previous page to return to the results."}
                    </p>
                </section>
            )}
            {(page > 1 || hasNext) && (
                <nav className="account-actions" aria-label="Order pages">
                    {page > 1 && (
                        <Link
                            className="button navy"
                            href={{
                                pathname: sandboxOrdersPath,
                                query: { q: search, page: page - 1 },
                            }}
                        >
                            Previous
                        </Link>
                    )}
                    <span>Page {page}</span>
                    {hasNext && (
                        <Link
                            className="button navy"
                            href={{
                                pathname: sandboxOrdersPath,
                                query: { q: search, page: page + 1 },
                            }}
                        >
                            Next
                        </Link>
                    )}
                </nav>
            )}
        </WorkspaceFrame>
    );
}
