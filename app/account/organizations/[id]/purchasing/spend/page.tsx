import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AccessDenied } from "@/lib/auth/permissions";
import { currentAccount } from "@/lib/auth/session";
import {
    InvalidSpendQuery,
    organizationSpend,
    spendGroups,
    spendQuery,
    spendUsd,
} from "@/lib/organization-spend";
import AccountFrame from "../../../../../account-frame";

export const metadata = { title: "Organization spend | Aviate Supply" };
export const dynamic = "force-dynamic";

export default async function SpendPage({
    params,
    searchParams,
}: {
    params: Promise<{ id: string }>;
    searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
    const session = await currentAccount();
    if (!session) redirect("/sign-in?returnTo=%2Faccount");
    const [{ id }, query] = await Promise.all([params, searchParams]);
    let report;
    let error: string | undefined;
    try {
        report = await organizationSpend(session, id, query);
    } catch (problem) {
        if (problem instanceof AccessDenied) notFound();
        if (!(problem instanceof InvalidSpendQuery)) throw problem;
        error = problem.message;
    }
    const defaults = report?.filters ?? spendQuery({});
    const base = `/account/organizations/${id}/purchasing`;
    const exportUrl = `/api/organizations/${id}/spend?${new URLSearchParams(defaults)}`;
    return (
        <AccountFrame>
            <Link className="purchasing-link" href={base}>
                Back to purchasing
            </Link>
            <section className="account-intro">
                <h1>Organization spend report</h1>
                {report && <p>{report.organizationName}</p>}
            </section>
            <section
                className="account-card purchasing-card"
                aria-label="Sandbox merchandise spend"
            >
                <p>
                    Recorded merchandise subtotals for sandbox orders, excluding
                    cancelled and pending-approval orders. Dates are inclusive
                    in Pacific Time.
                </p>
                <form method="get" className="shopping-form">
                    <fieldset className="purchasing-fields">
                        <label>
                            Group by{" "}
                            <select name="group" defaultValue={defaults.group}>
                                {Object.entries(spendGroups).map(
                                    ([key, label]) => (
                                        <option key={key} value={key}>
                                            {label}
                                        </option>
                                    ),
                                )}
                            </select>
                        </label>
                        <label>
                            From{" "}
                            <input
                                name="from"
                                type="date"
                                defaultValue={defaults.from}
                                required
                            />
                        </label>
                        <label>
                            To{" "}
                            <input
                                name="to"
                                type="date"
                                defaultValue={defaults.to}
                                required
                            />
                        </label>
                        <button className="button navy">Run report</button>
                    </fieldset>
                </form>
                {error && (
                    <p className="error" role="alert">
                        {error}
                    </p>
                )}
                {report &&
                    (report.rows.length ? (
                        <>
                            <p>
                                <a href={exportUrl} download>
                                    Download CSV
                                </a>
                            </p>
                            {report.truncated && (
                                <p>
                                    First 100 groups shown. The CSV includes up
                                    to 5,000 groups.
                                </p>
                            )}
                            <div className="workspace-table">
                                <table>
                                    <caption>
                                        {spendGroups[defaults.group]} spend
                                    </caption>
                                    <thead>
                                        <tr>
                                            <th scope="col">
                                                {spendGroups[defaults.group]}
                                            </th>
                                            <th scope="col">Orders</th>
                                            <th scope="col">Units</th>
                                            <th scope="col">
                                                Merchandise subtotal
                                            </th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {report.rows.map(
                                            ({
                                                key,
                                                label,
                                                orders,
                                                units,
                                                subtotalCents,
                                            }) => (
                                                <tr key={key}>
                                                    <th scope="row">{label}</th>
                                                    <td>{orders}</td>
                                                    <td>{units}</td>
                                                    <td>
                                                        $
                                                        {spendUsd(
                                                            subtotalCents,
                                                        )}
                                                    </td>
                                                </tr>
                                            ),
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </>
                    ) : (
                        <p>No sandbox order lines in this period.</p>
                    ))}
            </section>
        </AccountFrame>
    );
}
