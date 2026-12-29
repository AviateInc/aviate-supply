import Link from "next/link";
import { redirect } from "next/navigation";
import { currentAccount } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { sandboxOrdersEnabled } from "@/lib/sandbox-orders";
import { staplesCatalogPreviewPath } from "@/lib/staples-catalog-preview";
import WorkspaceFrame from "./workspace-frame";
import AccountFrame from "../account-frame";

export const metadata = { title: "Staff workspace | Aviate Supply" };
export const dynamic = "force-dynamic";

export default async function Admin() {
    const session = await currentAccount();

    if (!session) redirect("/sign-in?returnTo=%2Fadmin");
    if (!can(session, "workspace:view")) {
        return (
            <AccountFrame>
                <section className="account-intro">
                    <h1>Staff access required</h1>
                    <p>
                        Your account does not have permission to open the staff
                        workspace.
                    </p>
                    <Link className="button navy" href="/account">
                        Your account
                    </Link>
                </section>
            </AccountFrame>
        );
    }

    const showSandbox =
        sandboxOrdersEnabled() && can(session, "sandbox-orders:read");

    return (
        <WorkspaceFrame session={session} currentPath="/admin">
            <section className="account-intro">
                <span className="eyebrow dark">STAFF WORKSPACE</span>
                <h1>Ready for the work ahead.</h1>
                <p>
                    Your operational workspace, with access based on your
                    assigned responsibilities.
                </p>
            </section>

            <div className="workspace-cards">
                {can(session, "organizations:read") && (
                    <section className="account-card">
                        <h2>Organizations</h2>
                        <p>
                            Review connected business accounts and membership
                            counts.
                        </p>
                        <Link
                            className="button navy"
                            href="/admin/organizations"
                        >
                            View organizations
                        </Link>
                    </section>
                )}

                {can(session, "catalog:read") && (
                    <section className="account-card">
                        <h2>Catalog operations</h2>
                        <p>
                            Review staged Staples products and supplier images.
                        </p>
                        <Link
                            className="button navy"
                            href={staplesCatalogPreviewPath}
                        >
                            Open Staples catalog preview
                        </Link>
                    </section>
                )}

                {can(session, "orders:read") && (
                    <section className="account-card">
                        <h2>Order operations</h2>
                        {showSandbox ? (
                            <>
                                <p>
                                    Review demo orders and simulate supplier
                                    fulfillment.
                                </p>
                                <Link
                                    className="button navy"
                                    href="/admin/sandbox-orders"
                                >
                                    View sandbox orders
                                </Link>
                            </>
                        ) : (
                            <p>Order tools are currently unavailable.</p>
                        )}
                    </section>
                )}

                {can(session, "finance:read") && (
                    <section className="account-card">
                        <h2>Finance</h2>
                        <p>
                            View eCommerce activity, order exceptions and
                            reporting exports.
                        </p>
                        <Link className="button navy" href="/admin/finance">
                            Open finance
                        </Link>
                    </section>
                )}
                {can(session, "analytics:read") && (
                    <section className="account-card">
                        <h2>Analytics</h2>
                        <p>
                            Explore sample financial trends and inventory
                            performance.
                        </p>
                        <Link className="button navy" href="/admin/analytics">
                            Open analytics
                        </Link>
                    </section>
                )}
            </div>
        </WorkspaceFrame>
    );
}
