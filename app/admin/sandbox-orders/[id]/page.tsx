import Link from "next/link";
import { notFound } from "next/navigation";
import { getSandboxOrder } from "@/lib/sandbox-order-workspace";
import { nextSandboxFulfillmentStatuses } from "@/lib/sandbox-fulfillment";
import { packageProgress } from "@/lib/sandbox-packages";
import SandboxPackageDetails from "../../../sandbox-package-details";
import { money } from "@/lib/products";
import WorkspaceFrame from "../../workspace-frame";
import {
    sandboxDate,
    sandboxOrdersPath,
    sandboxOrdersSession,
} from "../workspace";
import FulfillmentForm from "./fulfillment-form";
import PackageForm from "./package-form";

export const metadata = { title: "Sandbox order | Aviate Supply" };
export const dynamic = "force-dynamic";

export default async function SandboxOrder({
    params,
}: {
    params: Promise<{ id: string }>;
}) {
    const session = await sandboxOrdersSession();
    const { id } = await params;
    const order = await getSandboxOrder(session, id);
    if (!order) notFound();

    return (
        <WorkspaceFrame session={session}>
            <section className="account-intro">
                <Link href={sandboxOrdersPath}>Back to sandbox orders</Link>
                <h1>Sandbox order</h1>
                <p className="sandbox-order-id">{order.id}</p>
                <p>
                    <time dateTime={order.created_at.toISOString()}>
                        {sandboxDate.format(order.created_at)}
                    </time>{" "}
                    UTC · {money(Number(order.subtotal_cents))} subtotal
                </p>
            </section>
            <section className="account-card">
                <h2>Order lines</h2>
                <div className="workspace-table">
                    <table aria-label="Order lines">
                        <thead>
                            <tr>
                                <th scope="col">Product</th>
                                <th scope="col">SKU</th>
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
                                    </th>
                                    <td>{line.sku_snapshot}</td>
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
            {order.jobs.map((job) => {
                const actions = nextSandboxFulfillmentStatuses(
                    job.status,
                ).filter((status) => status !== "shipped");
                const latest = job.events[0];
                const supplierLines = order.lines.filter(
                    ({ supplier }) => supplier === job.supplier,
                );
                const allocated = new Map<string, number>();
                for (const parcel of job.packages)
                    for (const item of parcel.items)
                        allocated.set(
                            item.order_item_id,
                            (allocated.get(item.order_item_id) ?? 0) +
                                item.quantity,
                        );
                const remaining = supplierLines
                    .map((line) => ({
                        ...line,
                        quantity: line.quantity - (allocated.get(line.id) ?? 0),
                    }))
                    .filter(({ quantity }) => quantity > 0);
                const ordered = supplierLines.reduce(
                    (sum, line) => sum + line.quantity,
                    0,
                );
                return (
                    <section
                        className="account-card"
                        key={job.supplier}
                        aria-label={`${job.supplier} fulfillment`}
                    >
                        <h2>{job.supplier} fulfillment</h2>
                        <p>
                            Current status{" "}
                            <strong className="sandbox-status">
                                {job.packages.length
                                    ? packageProgress(job.packages, ordered)
                                    : job.status}
                            </strong>
                        </p>
                        {latest?.tracking_number && (
                            <p>
                                Tracking {latest.carrier} ·{" "}
                                {latest.tracking_number}
                            </p>
                        )}
                        {actions.length > 0 && (
                            <FulfillmentForm
                                key={latest?.event_id ?? "queued"}
                                orderId={order.id}
                                supplier={job.supplier}
                                actions={actions}
                            />
                        )}
                        {job.packages.map((parcel) => (
                            <SandboxPackageDetails
                                key={parcel.id}
                                parcel={parcel}
                            >
                                {!parcel.delivered_at && (
                                    <PackageForm
                                        orderId={order.id}
                                        supplier={job.supplier}
                                        packageId={parcel.id}
                                    />
                                )}
                            </SandboxPackageDetails>
                        ))}
                        {job.status === "acknowledged" &&
                            remaining.length > 0 && (
                                <PackageForm
                                    key={job.packages.length}
                                    orderId={order.id}
                                    supplier={job.supplier}
                                    lines={remaining}
                                />
                            )}
                        {job.events.length > 0 ? (
                            <div className="workspace-table">
                                <table>
                                    <caption>
                                        {job.supplier} event history
                                    </caption>
                                    <thead>
                                        <tr>
                                            <th scope="col">Status</th>
                                            <th scope="col">Recorded (UTC)</th>
                                            <th scope="col">Recorded by</th>
                                            <th scope="col">Details</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {job.events.map((event) => (
                                            <tr key={event.event_id}>
                                                <th
                                                    scope="row"
                                                    className="sandbox-status"
                                                >
                                                    {event.status}
                                                </th>
                                                <td>
                                                    <time
                                                        dateTime={event.recorded_at.toISOString()}
                                                    >
                                                        {sandboxDate.format(
                                                            event.recorded_at,
                                                        )}
                                                    </time>
                                                </td>
                                                <td>{event.actor}</td>
                                                <td>
                                                    {event.reason ??
                                                        (event.tracking_number
                                                            ? `${event.carrier} · ${event.tracking_number}`
                                                            : "—")}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        ) : (
                            <p>No supplier events recorded.</p>
                        )}
                    </section>
                );
            })}
        </WorkspaceFrame>
    );
}
