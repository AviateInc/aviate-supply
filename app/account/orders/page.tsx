import Link from "next/link";
import { redirect } from "next/navigation";
import { currentAccount } from "@/lib/auth/session";
import { listAccountOrders } from "@/lib/account-orders";
import { money } from "@/lib/products";
import { orderDate, ordersPath, orderStatusLabels } from "./order-display";

export const metadata = { title: "Your orders | Aviate Supply" };
export const dynamic = "force-dynamic";

export default async function Orders({
    searchParams,
}: {
    searchParams: Promise<{ q?: string | string[]; page?: string | string[] }>;
}) {
    const session = await currentAccount();
    if (!session)
        redirect(`/sign-in?returnTo=${encodeURIComponent(ordersPath)}`);
    const params = await searchParams;
    const { orders, query, page, hasNext } = await listAccountOrders(
        session,
        typeof params.q === "string" ? params.q : "",
        typeof params.page === "string" ? Number(params.page) : 1,
    );
    const link = (number: number) => ({
        pathname: ordersPath,
        query: { ...(query ? { q: query } : {}), page: number },
    });

    return (
        <>
            <section className="account-intro">
                <Link href="/account">Back to your account</Link>
                <h1>Your orders</h1>
                <p>
                    Review your sandbox orders and their simulated fulfillment
                    updates.
                </p>
            </section>
            <form
                className="organization-form"
                action={ordersPath}
                role="search"
            >
                <label>
                    Order ID, SKU, product or supplier
                    <input
                        type="search"
                        name="q"
                        defaultValue={query}
                        maxLength={100}
                    />
                </label>
                <button type="submit" className="button navy">
                    Search orders
                </button>
                {query && <Link href={ordersPath}>Clear search</Link>}
            </form>
            {orders.length ? (
                <div className="workspace-table">
                    <table aria-label="Your sandbox orders">
                        <thead>
                            <tr>
                                <th scope="col">Order</th>
                                <th scope="col">Placed (PT)</th>
                                <th scope="col">Status</th>
                                <th scope="col">Subtotal</th>
                            </tr>
                        </thead>
                        <tbody>
                            {orders.map((order) => (
                                <tr key={order.id}>
                                    <th scope="row">
                                        <Link
                                            href={`${ordersPath}/${order.id}`}
                                            prefetch={false}
                                        >
                                            {order.id}
                                        </Link>
                                    </th>
                                    <td>
                                        <time
                                            dateTime={order.created_at.toISOString()}
                                        >
                                            {orderDate.format(order.created_at)}
                                        </time>
                                    </td>
                                    <td>{orderStatusLabels[order.status]}</td>
                                    <td>
                                        {money(Number(order.subtotal_cents))}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : (
                <p>
                    {query || page > 1
                        ? "No orders match this page."
                        : "You haven’t placed any sandbox orders yet."}
                </p>
            )}
            {(page > 1 || hasNext) && (
                <nav className="account-actions" aria-label="Order pages">
                    {page > 1 && (
                        <Link
                            className="button navy"
                            href={link(page - 1)}
                            prefetch={false}
                        >
                            Previous
                        </Link>
                    )}
                    <span>Page {page}</span>
                    {hasNext && (
                        <Link
                            className="button navy"
                            href={link(page + 1)}
                            prefetch={false}
                        >
                            Next
                        </Link>
                    )}
                </nav>
            )}
        </>
    );
}
