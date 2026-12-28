import Link from "next/link";
import { notFound } from "next/navigation";
import {
    getStaplesAttempt,
    staplesReconciliationPath,
    staplesReviewReasons,
} from "@/lib/staples-reconciliation";
import WorkspaceFrame from "../../workspace-frame";
import {
    AttemptStatus,
    handleStaplesAccess,
    StaplesTime,
    staplesWorkspaceSession,
} from "../workspace";

export const metadata = { title: "Staples test PO | Aviate Supply" };
export const dynamic = "force-dynamic";

export default async function StaplesAttempt({
    params,
}: {
    params: Promise<{ id: string }>;
}) {
    const session = await staplesWorkspaceSession();
    const { id } = await params;
    const attempt = await getStaplesAttempt(session, id).catch(
        handleStaplesAccess,
    );
    if (!attempt) notFound();
    const needsReview = staplesReviewReasons(attempt).length > 0;
    return (
        <WorkspaceFrame
            session={session}
            currentPath={staplesReconciliationPath}
        >
            <section className="account-intro">
                <Link href={staplesReconciliationPath}>
                    Back to Staples reconciliation
                </Link>
                <h1>Staples test purchase order</h1>
                <p className="sandbox-order-id">{attempt.orderId}</p>
            </section>
            <section className="account-card">
                <h2>PO attempt</h2>
                <AttemptStatus attempt={attempt} />
                <dl>
                    <dt>Outbound payload</dt>
                    <dd>{attempt.payloadId}</dd>
                    <dt>Send started</dt>
                    <dd>
                        <StaplesTime value={attempt.submittedAt} />
                    </dd>
                </dl>
                {needsReview && (
                    <p>
                        Reconcile the Aviate PO and document references against
                        Staples’ records before taking a dispatch or fulfillment
                        action.
                    </p>
                )}
            </section>
            <section className="account-card">
                <h2>Line quantities</h2>
                <div className="workspace-table">
                    <table aria-label="Staples PO line quantities">
                        <thead>
                            <tr>
                                <th scope="col">Line</th>
                                <th scope="col">Staples SKU</th>
                                <th scope="col">Unit</th>
                                <th scope="col">Ordered</th>
                                <th scope="col">Confirmed</th>
                                <th scope="col">Shipped</th>
                                <th scope="col">Unshipped</th>
                            </tr>
                        </thead>
                        <tbody>
                            {attempt.lines.map((line) => (
                                <tr key={line.number}>
                                    <th scope="row">{line.number}</th>
                                    <td>{line.sku}</td>
                                    <td>{line.uom}</td>
                                    <td>{line.ordered}</td>
                                    <td>{line.confirmed}</td>
                                    <td>{line.shipped}</td>
                                    <td>{line.ordered - line.shipped}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </section>
            <section className="account-card">
                <h2>Order confirmations</h2>
                {attempt.confirmations.length ? (
                    <ul className="membership-list">
                        {attempt.confirmations.map((confirmation) => (
                            <li key={confirmation.payloadId}>
                                <strong>{confirmation.reference}</strong>
                                <dl>
                                    <dt>Payload</dt>
                                    <dd>{confirmation.payloadId}</dd>
                                    <dt>Notice issued</dt>
                                    <dd>
                                        <StaplesTime
                                            value={confirmation.noticeAt}
                                        />
                                    </dd>
                                    <dt>Received</dt>
                                    <dd>
                                        <StaplesTime
                                            value={confirmation.receivedAt}
                                        />
                                    </dd>
                                </dl>
                                <ul>
                                    {confirmation.items.map((item) => (
                                        <li key={item.line}>
                                            Line {item.line}, {item.quantity}{" "}
                                            confirmed
                                            {item.estimatedShipAt && (
                                                <>
                                                    {" "}
                                                    · Estimated ship{" "}
                                                    <StaplesTime
                                                        value={
                                                            item.estimatedShipAt
                                                        }
                                                    />
                                                </>
                                            )}
                                            {item.estimatedDeliveryAt && (
                                                <>
                                                    {" "}
                                                    · Estimated delivery{" "}
                                                    <StaplesTime
                                                        value={
                                                            item.estimatedDeliveryAt
                                                        }
                                                    />
                                                </>
                                            )}
                                        </li>
                                    ))}
                                </ul>
                            </li>
                        ))}
                    </ul>
                ) : (
                    <p>No business confirmation recorded.</p>
                )}
            </section>
            <section className="account-card">
                <h2>Advance ship notices</h2>
                {attempt.shipments.length ? (
                    <ul className="membership-list">
                        {attempt.shipments.map((shipment) => (
                            <li key={shipment.payloadId}>
                                <strong>{shipment.reference}</strong>
                                <dl>
                                    <dt>Payload</dt>
                                    <dd>{shipment.payloadId}</dd>
                                    <dt>Carrier and tracking</dt>
                                    <dd>
                                        {shipment.carrier} {shipment.tracking}
                                    </dd>
                                    <dt>Shipped</dt>
                                    <dd>
                                        <StaplesTime
                                            value={shipment.shippedAt}
                                        />
                                    </dd>
                                </dl>
                                <ul>
                                    {shipment.items.map((item) => (
                                        <li key={item.line}>
                                            Line {item.line}, {item.quantity}{" "}
                                            shipped
                                        </li>
                                    ))}
                                </ul>
                            </li>
                        ))}
                    </ul>
                ) : (
                    <p>No shipment notice recorded.</p>
                )}
            </section>
        </WorkspaceFrame>
    );
}
