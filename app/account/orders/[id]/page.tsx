import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { currentAccount } from "@/lib/auth/session";
import { getAccountOrder, orderStatusLabels } from "@/lib/account-orders";
import { money } from "@/lib/products";
import { packageProgress } from "@/lib/sandbox-packages";
import SandboxPackageDetails from "../../../sandbox-package-details";
import { orderDate, ordersPath } from "../order-display";
import Reorder from "./reorder";

export const metadata = { title: "Order details | Aviate Supply" };
export const dynamic = "force-dynamic";

const shipmentLabels = {
    queued: "Awaiting supplier update",
    acknowledged: "Acknowledged",
    rejected: "Rejected by supplier",
    shipped: "Shipped",
    delivered: "Delivered",
};

export default async function Order({
    params,
}: {
    params: Promise<{ id: string }>;
}) {
    const session = await currentAccount();
    if (!session)
        redirect(`/sign-in?returnTo=${encodeURIComponent(ordersPath)}`);
    const { id } = await params;
    const order = await getAccountOrder(session, id);
    if (!order) notFound();

    return (
        <>
            <section className="account-intro">
                <Link href={ordersPath}>Back to your orders</Link>
                <h1>Sandbox order details</h1>
                <p className="sandbox-order-id">{order.id}</p>
                <p>
                    Placed{" "}
                    <time dateTime={order.created_at.toISOString()}>
                        {orderDate.format(order.created_at)} PT
                    </time>{" "}
                    · {orderStatusLabels[order.status]}
                </p>
                <p>
                    <strong>
                        Subtotal {money(Number(order.subtotal_cents))}
                    </strong>
                </p>
                <a
                    className="button navy"
                    href={`/api/account/orders/${order.id}/receipt`}
                    download
                >
                    Download sandbox receipt
                </a>
            </section>
            <section className="account-card">
                <h2>Order items</h2>
                <div className="workspace-table">
                    <table aria-label="Order items">
                        <thead>
                            <tr>
                                <th scope="col">Product</th>
                                <th scope="col">Supplier</th>
                                <th scope="col">Quantity</th>
                                <th scope="col">Unit price</th>
                            </tr>
                        </thead>
                        <tbody>
                            {order.lines.map((line) => (
                                <tr key={line.id}>
                                    <th scope="row">
                                        {line.description_snapshot}
                                        <br />
                                        {line.sku_snapshot}
                                    </th>
                                    <td>{line.supplier}</td>
                                    <td>
                                        {line.quantity} {line.uom_snapshot}
                                    </td>
                                    <td>{money(line.unit_price_cents)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </section>
            {order.lines.length > 0 && <Reorder orderId={order.id} />}
            {order.staplesTestPackages.length > 0 && (
                <section className="account-card">
                    <h2>Staples test shipments</h2>
                    <p>
                        {packageProgress(
                            order.staplesTestPackages,
                            order.lines
                                .filter((line) => line.supplier === "Staples")
                                .reduce(
                                    (total, line) => total + line.quantity,
                                    0,
                                ),
                        )}
                    </p>
                    {order.staplesTestPackages.map((parcel) => (
                        <SandboxPackageDetails
                            key={parcel.id}
                            parcel={parcel}
                        />
                    ))}
                </section>
            )}
            <section className="account-card" id="fulfillment">
                <h2>Simulated fulfillment</h2>
                {order.shipments.length ? (
                    <dl>
                        {order.shipments.map((shipment) => {
                            const packages = order.packages.filter(
                                ({ supplier }) =>
                                    supplier === shipment.supplier,
                            );
                            const ordered = order.lines.reduce(
                                (sum, line) =>
                                    sum +
                                    (line.supplier === shipment.supplier
                                        ? line.quantity
                                        : 0),
                                0,
                            );
                            return (
                                <div key={shipment.supplier}>
                                    <dt>{shipment.supplier}</dt>
                                    <dd>
                                        <p>
                                            {packages.length
                                                ? packageProgress(
                                                      packages,
                                                      ordered,
                                                  )
                                                : shipmentLabels[
                                                      shipment.status
                                                  ]}
                                            {!packages.length &&
                                                shipment.tracking_number && (
                                                    <>
                                                        {" "}
                                                        · {
                                                            shipment.carrier
                                                        }{" "}
                                                        {
                                                            shipment.tracking_number
                                                        }
                                                    </>
                                                )}
                                        </p>
                                        {packages.map((parcel) => (
                                            <SandboxPackageDetails
                                                key={parcel.id}
                                                parcel={parcel}
                                            />
                                        ))}
                                    </dd>
                                </div>
                            );
                        })}
                    </dl>
                ) : (
                    <p>Fulfillment updates will appear here.</p>
                )}
            </section>
        </>
    );
}
