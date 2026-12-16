import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AccessDenied } from "@/lib/auth/permissions";
import { currentAccount } from "@/lib/auth/session";
import { organizationPurchasing } from "@/lib/organization-purchasing";
import {
    dimensionKinds,
    dimensionLabels,
} from "@/lib/organization-purchasing-input";
import { money } from "@/lib/products";
import { pricingHref } from "@/lib/catalog-query";
import { orderStatusLabels, orderTimeZone } from "@/lib/account-orders";
import { punchoutSession } from "@/lib/punchout";
import AccountFrame from "../../../../account-frame";
import { viewCartHref } from "../../../../shopping-actions";
import PurchaseForm from "./purchase-form";

export const metadata = { title: "Organization purchasing | Aviate Supply" };
export const dynamic = "force-dynamic";
type Purchasing = Awaited<ReturnType<typeof organizationPurchasing>>;
const pacific = new Intl.DateTimeFormat("en-US", {
    timeZone: orderTimeZone,
    dateStyle: "medium",
    timeStyle: "short",
});
const date = (value: Date) => `${pacific.format(value)} PT`;
const statuses = {
    pending: "Awaiting approval",
    approved: "Approved",
    rejected: "Rejected",
};

function Approvers({
    people,
    selected = "",
}: {
    people: Purchasing["approvers"];
    selected?: string;
}) {
    return (
        <label>
            Designated approver
            <select name="approverId" required defaultValue={selected}>
                <option value="" disabled>
                    Select a current approver
                </option>
                {people.map(({ id, name }) => (
                    <option value={id} key={id}>
                        {name}
                    </option>
                ))}
            </select>
        </label>
    );
}

function DimensionForm({
    organizationId,
    dimension,
}: {
    organizationId: string;
    dimension?: Purchasing["dimensions"][number];
}) {
    return (
        <PurchaseForm action="dimension" organizationId={organizationId}>
            {dimension ? (
                <>
                    <input type="hidden" name="id" value={dimension.id} />
                    <input type="hidden" name="kind" value={dimension.kind} />
                </>
            ) : (
                <label>
                    Type
                    <select name="kind">
                        {dimensionKinds.map((kind) => (
                            <option key={kind} value={kind}>
                                {dimensionLabels[kind]}
                            </option>
                        ))}
                    </select>
                </label>
            )}
            <label>
                Code{" "}
                <input
                    name="code"
                    defaultValue={dimension?.code}
                    required
                    maxLength={40}
                    pattern="[A-Za-z0-9][A-Za-z0-9_.\-]{0,39}"
                />
            </label>
            <label>
                Name{" "}
                <input
                    name="name"
                    defaultValue={dimension?.name}
                    required
                    maxLength={120}
                />
            </label>
            <label className="purchase-checkbox">
                <input
                    name="active"
                    type="checkbox"
                    defaultChecked={dimension?.active ?? true}
                />{" "}
                Active
            </label>
            <button className="button navy">
                {dimension ? "Save classification" : "Add classification"}
            </button>
        </PurchaseForm>
    );
}

function PurchasingSettings({
    data,
    organizationId,
}: {
    data: Purchasing;
    organizationId: string;
}) {
    const current = data.approvers.some(
        ({ id }) => id === data.policy?.approverId,
    )
        ? data.policy?.approverId
        : undefined;
    return (
        <section
            className="account-card purchasing-card"
            id="purchasing-settings"
        >
            <h2>Purchasing settings</h2>
            <p>
                <Link
                    href={`/account/organizations/${organizationId}/purchasing/destinations`}
                >
                    Manage checkout destinations
                </Link>
            </p>
            <h3>Limit and approval route</h3>
            <p>
                The limit applies to the merchandise subtotal of each
                requisition. Every submission goes to the designated approver.
            </p>
            {data.approvers.length > 0 ? (
                <PurchaseForm
                    key={data.policy?.revision ?? 0}
                    action="policy"
                    organizationId={organizationId}
                >
                    <input
                        type="hidden"
                        name="revision"
                        value={data.policy?.revision ?? 0}
                    />
                    <label>
                        Per-requisition limit (USD){" "}
                        <input
                            name="limit"
                            type="number"
                            min="0.01"
                            max="1000000000"
                            step="0.01"
                            defaultValue={
                                data.policy
                                    ? data.policy.limitCents / 100
                                    : undefined
                            }
                            required
                        />
                    </label>
                    <Approvers people={data.approvers} selected={current} />
                    <button className="button navy">
                        Save purchasing policy
                    </button>
                </PurchaseForm>
            ) : (
                <p>
                    Assign an active buyer-facing approver in{" "}
                    <Link href={`/account/organizations/${organizationId}`}>
                        membership settings
                    </Link>{" "}
                    to configure a policy.
                </p>
            )}

            <h3>Departments, locations and cost centers</h3>
            <p>
                Archive a classification by clearing Active. Submitted
                requisitions retain their original codes and names.
            </p>
            {data.dimensions.map((dimension) => (
                <details
                    key={`${dimension.id}:${dimension.code}:${dimension.name}:${dimension.active}`}
                >
                    <summary>
                        {dimensionLabels[dimension.kind]} · {dimension.code} ·{" "}
                        {dimension.name}
                        {dimension.active ? "" : " · Archived"}
                    </summary>
                    <DimensionForm
                        organizationId={organizationId}
                        dimension={dimension}
                    />
                </details>
            ))}
            <details>
                <summary>Add a department, location or cost center</summary>
                <DimensionForm organizationId={organizationId} />
            </details>
        </section>
    );
}

function SubmitRequisition({
    data,
    organizationId,
}: {
    data: Purchasing;
    organizationId: string;
}) {
    const { preview, policy, detail, actor } = data;
    const revise =
        detail?.submittedBy === actor &&
        detail.status === "rejected" &&
        !detail.revised
            ? detail
            : null;
    return (
        <section className="account-card purchasing-card" id="request">
            <h2>
                {revise
                    ? `Submit version ${revise.version + 1}`
                    : "Submit a requisition"}
            </h2>
            <p>
                Review your saved cart using this organization’s pricing. After
                approval, the same cart can be used at checkout.
            </p>
            <p>
                <Link href={viewCartHref(organizationId)}>Open your cart</Link>
            </p>
            {!policy ? (
                <p>
                    Ask your organization administrator to configure a
                    purchasing policy.
                </p>
            ) : !preview ? (
                <p>
                    Add eligible items to your account cart and resolve
                    unavailable products or quantities.
                </p>
            ) : (
                <>
                    <p>
                        {preview.mode === "demo"
                            ? "Sample pricing"
                            : "Current catalog pricing"}{" "}
                        · {money(preview.subtotalCents)} merchandise subtotal ·{" "}
                        {money(policy.limitCents)} limit
                    </p>
                    <ul className="shopping-list">
                        {preview.lines.map((line) => (
                            <li key={line.id}>
                                {line.quantity} × {line.name} · {line.sku} ·{" "}
                                {line.supplier} · {money(line.unitCents)} per
                                order unit
                            </li>
                        ))}
                    </ul>
                    {preview.subtotalCents > policy.limitCents ? (
                        <p>
                            This cart exceeds the organization’s requisition
                            limit.
                        </p>
                    ) : policy.approverId === actor ? (
                        <p>
                            Ask an organization administrator to designate a
                            different approver for your requisition.
                        </p>
                    ) : (
                        <PurchaseForm
                            action="submit"
                            organizationId={organizationId}
                            key={revise?.id ?? "new"}
                        >
                            <input
                                type="hidden"
                                name="previousId"
                                value={revise?.id ?? ""}
                            />
                            <input
                                type="hidden"
                                name="priceHash"
                                value={preview.priceHash}
                            />
                            <input
                                type="hidden"
                                name="revision"
                                value={preview.revision}
                            />
                            <input
                                type="hidden"
                                name="policyRevision"
                                value={policy.revision}
                            />
                            <label>
                                Title{" "}
                                <input
                                    name="title"
                                    maxLength={120}
                                    defaultValue={revise?.title}
                                    required
                                />
                            </label>
                            <label>
                                Business reason{" "}
                                <textarea
                                    name="note"
                                    rows={3}
                                    maxLength={2000}
                                    defaultValue={revise?.note}
                                />
                            </label>
                            {dimensionKinds.map((kind) => {
                                const choices = data.dimensions.filter(
                                    (item) => item.active && item.kind === kind,
                                );
                                return (
                                    choices.length > 0 && (
                                        <label key={kind}>
                                            {dimensionLabels[kind]}{" "}
                                            <select
                                                name="dimension"
                                                defaultValue={
                                                    revise?.dimensions.find(
                                                        (item) =>
                                                            item.kind ===
                                                                kind &&
                                                            choices.some(
                                                                ({ id }) =>
                                                                    id ===
                                                                    item.id,
                                                            ),
                                                    )?.id ?? ""
                                                }
                                            >
                                                <option value="">
                                                    Select if applicable
                                                </option>
                                                {choices.map(
                                                    ({ id, name, code }) => (
                                                        <option
                                                            value={id}
                                                            key={id}
                                                        >
                                                            {code} · {name}
                                                        </option>
                                                    ),
                                                )}
                                            </select>
                                        </label>
                                    )
                                );
                            })}
                            <p>Routes to {policy.approverName}.</p>
                            <button className="button gold">
                                {revise
                                    ? "Submit revised requisition"
                                    : "Submit for approval"}
                            </button>
                        </PurchaseForm>
                    )}
                </>
            )}
        </section>
    );
}

function RequisitionDetail({
    data,
    organizationId,
    base,
}: {
    data: Purchasing;
    organizationId: string;
    base: string;
}) {
    const { detail, events, actor, approve, administer, approvers } = data;
    if (!detail) return null;
    const pending = detail.status === "pending";
    const candidates = approvers.filter(
        ({ id }) => id !== detail.submittedBy && id !== detail.approverId,
    );
    return (
        <section className="account-card purchasing-card" id="requisition">
            <h2>
                {detail.title} · Version {detail.version}
            </h2>
            <p>
                {statuses[detail.status]} ·{" "}
                {detail.catalogMode === "demo"
                    ? "Sample pricing"
                    : "Catalog pricing"}
            </p>
            <p>
                Submitted by {detail.submitterName} on{" "}
                {date(detail.submittedAt)}. Designated approver{" "}
                {detail.approverName}.
            </p>
            {detail.note && <p className="purchase-note">{detail.note}</p>}
            {detail.previousId && (
                <p>
                    <Link
                        href={`${base}?request=${detail.previousId}#requisition`}
                    >
                        View previous version
                    </Link>
                </p>
            )}
            {detail.dimensions.length > 0 && (
                <ul className="shopping-list">
                    {detail.dimensions.map((dimension) => (
                        <li key={dimension.id}>
                            {dimensionLabels[dimension.kind]} · {dimension.code}{" "}
                            · {dimension.name}
                        </li>
                    ))}
                </ul>
            )}
            <div className="workspace-table">
                <table>
                    <caption>Submitted items and prices</caption>
                    <thead>
                        <tr>
                            <th scope="col">Product</th>
                            <th scope="col">Supplier</th>
                            <th scope="col">Quantity</th>
                            <th scope="col">Unit price</th>
                        </tr>
                    </thead>
                    <tbody>
                        {detail.lines.map((line) => (
                            <tr key={line.productId}>
                                <th scope="row">
                                    {line.name} · {line.sku}
                                </th>
                                <td>{line.supplier}</td>
                                <td>
                                    {line.quantity} {line.unit}
                                </td>
                                <td>{money(line.unitCents)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            <p>
                Merchandise subtotal{" "}
                <strong>{money(detail.subtotalCents)}</strong> · Limit at
                submission {money(detail.policyLimitCents)}
            </p>
            {detail.orderId ? (
                <p>
                    Used for sandbox order{" "}
                    {detail.submittedBy === actor ? (
                        <Link href={`/account/orders/${detail.orderId}`}>
                            {detail.orderId.slice(0, 8).toUpperCase()}
                        </Link>
                    ) : (
                        detail.orderId.slice(0, 8).toUpperCase()
                    )}
                </p>
            ) : detail.status === "approved" &&
              detail.submittedBy === actor &&
              data.buy ? (
                <p>
                    <Link href={pricingHref("/checkout", organizationId)}>
                        Open organization checkout
                    </Link>
                </p>
            ) : null}
            {pending && !detail.routeAvailable && (
                <p role="status">
                    The assigned approver no longer has purchasing access. An
                    organization administrator can reassign this request.
                </p>
            )}
            {pending &&
                approve &&
                detail.approverId === actor &&
                detail.submittedBy !== actor && (
                    <PurchaseForm
                        action="decide"
                        organizationId={organizationId}
                    >
                        <input
                            type="hidden"
                            name="requisitionId"
                            value={detail.id}
                        />
                        <label>
                            Decision note (required for rejection){" "}
                            <textarea name="note" rows={3} maxLength={2000} />
                        </label>
                        <div className="shopping-links">
                            <button
                                className="button gold"
                                name="decision"
                                value="approve"
                            >
                                Approve requisition
                            </button>
                            <button
                                className="button navy"
                                name="decision"
                                value="reject"
                            >
                                Reject requisition
                            </button>
                        </div>
                    </PurchaseForm>
                )}
            {pending && administer && candidates.length > 0 && (
                <details>
                    <summary>Reassign approver</summary>
                    <PurchaseForm
                        action="reroute"
                        organizationId={organizationId}
                    >
                        <input
                            type="hidden"
                            name="requisitionId"
                            value={detail.id}
                        />
                        <Approvers people={candidates} />
                        <label>
                            Reason for reassignment{" "}
                            <textarea
                                name="note"
                                rows={3}
                                maxLength={2000}
                                required
                            />
                        </label>
                        <button className="button navy">
                            Save reassignment
                        </button>
                    </PurchaseForm>
                </details>
            )}
            <h3>Decision history</h3>
            <ul className="shopping-list">
                <li>
                    Submitted by {detail.submitterName} ·{" "}
                    {date(detail.submittedAt)}
                </li>
                {events.map((event, index) => (
                    <li key={index}>
                        {event.action === "rerouted"
                            ? `Reassigned to ${event.approverName}`
                            : statuses[event.action]}{" "}
                        by {event.actorName} · {date(event.createdAt)}
                        {event.note && (
                            <p className="purchase-note">{event.note}</p>
                        )}
                    </li>
                ))}
            </ul>
            {!pending &&
                detail.status === "rejected" &&
                !detail.revised &&
                actor === detail.submittedBy &&
                data.buy && (
                    <p>
                        <Link href="#request">
                            Review the cart and submit a revised version
                        </Link>
                    </p>
                )}
        </section>
    );
}

export default async function PurchasingPage({
    params,
    searchParams,
}: {
    params: Promise<{ id: string }>;
    searchParams: Promise<{ request?: string; page?: string }>;
}) {
    const session = await currentAccount();
    if (!session) redirect("/sign-in?returnTo=%2Faccount");
    if (await punchoutSession()) redirect("/");
    const [{ id }, query] = await Promise.all([params, searchParams]);
    let data;
    try {
        data = await organizationPurchasing(
            session,
            id,
            query.request,
            Number(query.page),
        );
    } catch (error) {
        if (error instanceof AccessDenied) notFound();
        throw error;
    }
    const base = `/account/organizations/${id}/purchasing`;
    const metrics = [
        ["Open requisitions", data.requests.open],
        ["Awaiting your approval", data.requests.awaitingYou],
        ["Approved", data.requests.approved],
        ["Rejected", data.requests.rejected],
        ["Requisitions without an active approver", data.requests.blocked],
        ["Sandbox orders", data.orders.count],
        ["Sandbox order subtotal", money(data.orders.spend)],
        [
            "Sandbox orders with supplier rejection",
            data.orders.shippingExceptions,
        ],
    ];
    return (
        <AccountFrame>
            <Link
                className="purchasing-link"
                href={`/account/organizations/${id}`}
            >
                Back to business account
            </Link>
            <section className="account-intro">
                <h1>{data.organizationName} purchasing</h1>
                <p>
                    {data.administer
                        ? "Organization-wide activity."
                        : "Your activity and requisitions assigned to you."}{" "}
                    Order figures reflect sandbox records.
                </p>
            </section>
            <section className="account-card purchasing-card">
                <h2>Purchasing overview</h2>
                {data.administer && (
                    <p>
                        <Link href={`${base}/spend`}>Open spend report</Link>
                    </p>
                )}
                <dl className="purchasing-metrics">
                    {metrics.map(([label, value]) => (
                        <div key={label}>
                            <dt>{label}</dt>
                            <dd>{value}</dd>
                        </div>
                    ))}
                </dl>
                <h3>Recent sandbox orders</h3>
                {data.recentOrders.length ? (
                    <ul className="shopping-list">
                        {data.recentOrders.map((order) => (
                            <li key={order.id}>
                                {order.buyerId === data.actor ? (
                                    <Link href={`/account/orders/${order.id}`}>
                                        Order{" "}
                                        {order.id.slice(0, 8).toUpperCase()}
                                    </Link>
                                ) : (
                                    `Order ${order.id.slice(0, 8).toUpperCase()}`
                                )}
                                {" · "}
                                {date(order.createdAt)} ·{" "}
                                {
                                    orderStatusLabels[
                                        order.status as keyof typeof orderStatusLabels
                                    ]
                                }{" "}
                                · {money(order.subtotalCents)}
                            </li>
                        ))}
                    </ul>
                ) : (
                    <p>
                        No organization sandbox orders are visible to this
                        account.
                    </p>
                )}
            </section>
            <RequisitionDetail data={data} organizationId={id} base={base} />
            {data.buy && <SubmitRequisition data={data} organizationId={id} />}
            <section className="account-card purchasing-card" id="requisitions">
                <h2>Requisitions</h2>
                {data.requisitions.length > 0 ? (
                    <div className="workspace-table">
                        <table>
                            <caption>
                                Requisitions visible to this account
                            </caption>
                            <thead>
                                <tr>
                                    <th scope="col">Requisition</th>
                                    <th scope="col">Submitted by</th>
                                    <th scope="col">Submitted</th>
                                    <th scope="col">Status</th>
                                    <th scope="col">Subtotal</th>
                                </tr>
                            </thead>
                            <tbody>
                                {data.requisitions.map((item) => (
                                    <tr key={item.id}>
                                        <th scope="row">
                                            <Link
                                                href={`${base}?request=${item.id}&page=${data.page}#requisition`}
                                            >
                                                {item.title} · v{item.version}
                                            </Link>
                                        </th>
                                        <td>{item.submitterName}</td>
                                        <td>{date(item.submittedAt)}</td>
                                        <td>{statuses[item.status]}</td>
                                        <td>{money(item.subtotalCents)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                ) : (
                    <p>No requisitions on this page.</p>
                )}
                {(data.page > 1 || data.hasNext) && (
                    <nav
                        className="shopping-links"
                        aria-label="Requisition pages"
                    >
                        {data.page > 1 && (
                            <Link
                                href={`${base}?page=${data.page - 1}#requisitions`}
                            >
                                Previous page
                            </Link>
                        )}
                        <span>Page {data.page}</span>
                        {data.hasNext && (
                            <Link
                                href={`${base}?page=${data.page + 1}#requisitions`}
                            >
                                Next page
                            </Link>
                        )}
                    </nav>
                )}
            </section>
            {data.administer && (
                <PurchasingSettings data={data} organizationId={id} />
            )}
        </AccountFrame>
    );
}
