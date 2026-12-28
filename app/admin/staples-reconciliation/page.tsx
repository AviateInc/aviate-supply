import Link from "next/link";
import {
    listStaplesAttempts,
    staplesReconciliationPath,
    staplesStalledMinutes,
} from "@/lib/staples-reconciliation";
import WorkspaceFrame from "../workspace-frame";
import {
    AttemptStatus,
    handleStaplesAccess,
    StaplesTime,
    staplesWorkspaceSession,
} from "./workspace";

export const metadata = { title: "Staples reconciliation | Aviate Supply" };
export const dynamic = "force-dynamic";

export default async function StaplesReconciliation({
    searchParams,
}: {
    searchParams: Promise<{
        q?: string | string[];
        review?: string | string[];
        page?: string | string[];
    }>;
}) {
    const session = await staplesWorkspaceSession();
    const params = await searchParams;
    const reviewOnly = params.review === "1";
    const { attempts, search, page, hasNext } = await listStaplesAttempts(
        session,
        {
            search: typeof params.q === "string" ? params.q : "",
            reviewOnly,
            requestedPage:
                typeof params.page === "string" ? Number(params.page) : 1,
        },
    ).catch(handleStaplesAccess);
    const query = { q: search, ...(reviewOnly ? { review: "1" } : {}) };
    return (
        <WorkspaceFrame
            session={session}
            currentPath={staplesReconciliationPath}
        >
            <section className="account-intro">
                <h1>Staples reconciliation</h1>
                <p>
                    Review test purchase orders, confirmations, and advance ship
                    notices. Sends unresolved for {staplesStalledMinutes}{" "}
                    minutes appear in the review filter.
                </p>
                <form
                    className="organization-form"
                    method="get"
                    action={staplesReconciliationPath}
                    role="search"
                >
                    <label>
                        PO, document or tracking reference
                        <input
                            name="q"
                            type="search"
                            maxLength={100}
                            defaultValue={search}
                            key={search}
                        />
                    </label>
                    <label className="purchase-checkbox">
                        <input
                            name="review"
                            type="checkbox"
                            value="1"
                            defaultChecked={reviewOnly}
                            key={String(reviewOnly)}
                        />
                        Needs review only
                    </label>
                    <button className="button navy">Apply filters</button>
                    {(search || reviewOnly) && (
                        <Link href={staplesReconciliationPath}>
                            Clear filters
                        </Link>
                    )}
                </form>
            </section>
            {attempts.length ? (
                <div className="workspace-table">
                    <table aria-label="Staples test purchase orders">
                        <thead>
                            <tr>
                                <th scope="col">Aviate PO</th>
                                <th scope="col">Outbound payload</th>
                                <th scope="col">Send started</th>
                                <th scope="col">PO status</th>
                            </tr>
                        </thead>
                        <tbody>
                            {attempts.map((attempt) => (
                                <tr key={attempt.orderId}>
                                    <th scope="row">
                                        <Link
                                            href={`${staplesReconciliationPath}/${attempt.orderId}`}
                                        >
                                            {attempt.orderId}
                                        </Link>
                                    </th>
                                    <td>{attempt.payloadId}</td>
                                    <td>
                                        <StaplesTime
                                            value={attempt.submittedAt}
                                        />
                                    </td>
                                    <td>
                                        <AttemptStatus attempt={attempt} />
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : (
                <section className="account-card">
                    <h2>
                        {search || reviewOnly || page > 1
                            ? "No matching test POs"
                            : "No Staples test POs yet"}
                    </h2>
                </section>
            )}
            {(page > 1 || hasNext) && (
                <nav
                    className="account-actions"
                    aria-label="Staples purchase order pages"
                >
                    {page > 1 && (
                        <Link
                            href={{
                                pathname: staplesReconciliationPath,
                                query: { ...query, page: page - 1 },
                            }}
                        >
                            Previous page
                        </Link>
                    )}
                    <span>Page {page}</span>
                    {hasNext && (
                        <Link
                            href={{
                                pathname: staplesReconciliationPath,
                                query: { ...query, page: page + 1 },
                            }}
                        >
                            Next page
                        </Link>
                    )}
                </nav>
            )}
        </WorkspaceFrame>
    );
}
