import Link from "next/link";
import { Package, ShoppingBag, Truck } from "lucide-react";
import type { AccountSession } from "@/lib/auth/session";
import {
    openAccountShipments,
    orderStatusLabels,
    recentAccountOrders,
} from "@/lib/account-orders";
import { openShoppingQuotes } from "@/lib/shopping-quotes";
import { money } from "@/lib/products";
import { orderDate } from "./orders/order-display";

export default async function AccountActivity({
    session,
}: {
    session: AccountSession;
}) {
    const [orders, shipments, quotes] = await Promise.allSettled([
        recentAccountOrders(session),
        openAccountShipments(session),
        openShoppingQuotes(session),
    ]);
    return (
        <section
            className="account-activity"
            aria-labelledby="account-activity"
        >
            <h2 id="account-activity">Recent activity</h2>
            <div className="account-grid">
                <section className="account-card">
                    <Package size={25} aria-hidden="true" />
                    <h3>Recent sandbox orders</h3>
                    {orders.status === "rejected" ? (
                        <p role="status">Orders are temporarily unavailable.</p>
                    ) : orders.value.length === 0 ? (
                        <p>No sandbox orders yet.</p>
                    ) : (
                        <ul className="membership-list">
                            {orders.value.map((order) => (
                                <li key={order.id}>
                                    <Link href={`/account/orders/${order.id}`}>
                                        <strong>
                                            Order{" "}
                                            {order.id.slice(0, 8).toUpperCase()}
                                        </strong>
                                    </Link>
                                    <p>
                                        {orderDate.format(order.created_at)} PT
                                        · {orderStatusLabels[order.status]} ·{" "}
                                        {money(Number(order.subtotal_cents))}
                                    </p>
                                </li>
                            ))}
                        </ul>
                    )}
                    <Link className="button navy" href="/account/orders">
                        View orders
                    </Link>
                </section>
                <section className="account-card">
                    <Truck size={25} aria-hidden="true" />
                    <h3>Open sandbox shipments</h3>
                    {shipments.status === "rejected" ? (
                        <p role="status">
                            Shipment activity is temporarily unavailable.
                        </p>
                    ) : shipments.value.length === 0 ? (
                        <p>No sandbox packages in transit.</p>
                    ) : (
                        <ul className="membership-list">
                            {shipments.value.map((shipment) => (
                                <li
                                    key={JSON.stringify([
                                        shipment.orderId,
                                        shipment.supplier,
                                        shipment.carrier,
                                        shipment.tracking,
                                    ])}
                                >
                                    <Link
                                        href={`/account/orders/${shipment.orderId}#fulfillment`}
                                    >
                                        <strong>
                                            {shipment.supplier} ·{" "}
                                            {shipment.tracking}
                                        </strong>
                                    </Link>
                                    <p>
                                        {shipment.carrier} · Shipped{" "}
                                        {orderDate.format(shipment.shippedAt)}{" "}
                                        PT
                                    </p>
                                </li>
                            ))}
                        </ul>
                    )}
                </section>
                <section className="account-card">
                    <ShoppingBag size={25} aria-hidden="true" />
                    <h3>Active quotes</h3>
                    {quotes.status === "rejected" ? (
                        <p role="status">Quotes are temporarily unavailable.</p>
                    ) : quotes.value.length === 0 ? (
                        <p>No active quotes in this catalog.</p>
                    ) : (
                        <ul className="membership-list">
                            {quotes.value.map((quote) => (
                                <li key={quote.id}>
                                    <Link
                                        href={`/account/shopping?quote=${quote.id}#quote-${quote.id}`}
                                    >
                                        <strong>
                                            Quote{" "}
                                            {quote.seriesId
                                                .slice(0, 8)
                                                .toUpperCase()}{" "}
                                            · Version {quote.version}
                                        </strong>
                                    </Link>
                                    <p>
                                        {quote.organizationName ??
                                            "Personal shopping"}{" "}
                                        · {money(Number(quote.subtotalCents))} ·
                                        Expires{" "}
                                        {orderDate.format(quote.expiresAt)} PT
                                    </p>
                                </li>
                            ))}
                        </ul>
                    )}
                    <Link className="button navy" href="/account/shopping">
                        Open shopping workspace
                    </Link>
                </section>
            </div>
        </section>
    );
}
