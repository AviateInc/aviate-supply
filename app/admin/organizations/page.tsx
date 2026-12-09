import { randomUUID } from "node:crypto";
import OrganizationForm from "./organization-form";
import Link from "next/link";
import { redirect } from "next/navigation";
import { currentAccount } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { organizationDirectory } from "@/lib/organizations";
import WorkspaceFrame from "../workspace-frame";
import AccountFrame from "../../account-frame";

export const metadata = { title: "Organizations | Aviate Supply" };
export const dynamic = "force-dynamic";

export default async function Organizations({
    searchParams,
}: {
    searchParams: Promise<{ page?: string }>;
}) {
    const session = await currentAccount();
    if (!session) redirect("/sign-in?returnTo=%2Fadmin%2Forganizations");
    if (!can(session, "organizations:read")) {
        return (
            <AccountFrame>
                <section className="account-intro">
                    <h1>Organization access required</h1>
                    <p>
                        You do not have permission to view the organization
                        directory.
                    </p>
                    <Link href="/account">Return to your account</Link>
                </section>
            </AccountFrame>
        );
    }

    const params = await searchParams;
    const result = await organizationDirectory(
        session,
        Number(params.page || 1),
    );

    return (
        <WorkspaceFrame session={session}>
            <section className="account-intro">
                <span className="eyebrow dark">BUSINESS ACCOUNTS</span>
                <h1>Organizations</h1>
                <p>
                    Connected organizations and their current membership counts.
                </p>
            </section>

            {can(session, "organizations:manage") && (
                <section className="account-card">
                    <h2>Create an organization</h2>
                    <p>
                        The initial administrator must have signed in to Aviate
                        Supply at least once.
                    </p>
                    <OrganizationForm requestId={randomUUID()} />
                </section>
            )}
            {result.organizations.length ? (
                <div className="workspace-table">
                    <table>
                        <caption>Organizations - page {result.page}</caption>
                        <thead>
                            <tr>
                                <th scope="col">Organization</th>
                                <th scope="col">Account type</th>
                                <th scope="col">Members</th>
                            </tr>
                        </thead>
                        <tbody>
                            {result.organizations.map((org) => (
                                <tr key={org.id}>
                                    <th scope="row">
                                        {can(
                                            session,
                                            "organizations:manage",
                                        ) ? (
                                            <Link
                                                href={
                                                    "/admin/organizations/" +
                                                    org.id
                                                }
                                            >
                                                {org.name}
                                            </Link>
                                        ) : (
                                            org.name
                                        )}{" "}
                                    </th>
                                    <td>
                                        {org.kind === "buyer"
                                            ? "Procurement buyer"
                                            : "Customer"}
                                    </td>
                                    <td>{org.members}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : (
                <section className="account-card">
                    <h2>
                        {result.page === 1
                            ? "No organizations yet"
                            : "No organizations on this page"}
                    </h2>
                    <p>
                        Business accounts will appear here after they have been
                        provisioned.
                    </p>
                </section>
            )}

            <nav className="account-actions" aria-label="Organization pages">
                {result.page > 1 && (
                    <Link
                        className="button navy"
                        href={"/admin/organizations?page=" + (result.page - 1)}
                    >
                        Previous
                    </Link>
                )}

                {result.hasNext && (
                    <Link
                        className="button navy"
                        href={"/admin/organizations?page=" + (result.page + 1)}
                    >
                        Next
                    </Link>
                )}
            </nav>
        </WorkspaceFrame>
    );
}
