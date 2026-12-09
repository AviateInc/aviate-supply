import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { currentAccount } from "@/lib/auth/session";
import { businessAccount } from "@/lib/organizations";
import { AccessDenied } from "@/lib/auth/permissions";
import AccountFrame from "../../../account-frame";

export const metadata = { title: "Business account | Aviate Supply" };
export const dynamic = "force-dynamic";

export default async function Organization({
    params,
}: {
    params: Promise<{ id: string }>;
}) {
    const session = await currentAccount();
    if (!session) redirect("/sign-in?returnTo=%2Faccount");
    let result;

    try {
        result = await businessAccount(session, (await params).id);
    } catch (error) {
        if (error instanceof AccessDenied) notFound();
        throw error;
    }

    return (
        <AccountFrame>
            <Link href="/account">Back to your account</Link>
            <section className="account-intro">
                <span className="eyebrow dark">BUSINESS ACCOUNT</span>
                <h1>{result.organization.name}</h1>
                <p>
                    Your roles:{" "}
                    {result.organization.roles
                        .map((role) => role.replaceAll("-", " "))
                        .join(", ")}
                    .
                </p>
            </section>

            {result.organization.roles.includes("organization-admin") ? (
                <section className="account-card">
                    <h2>Organization members</h2>
                    <p>Members with access to this business account.</p>

                    <div className="workspace-table">
                        <table>
                            <caption>
                                Current members
                                {result.hasMoreMembers
                                    ? " ? first 100 shown"
                                    : ""}
                            </caption>

                            <thead>
                                <tr>
                                    <th scope="col">Name</th>
                                    <th scope="col">Email</th>
                                    <th scope="col">Roles</th>
                                </tr>
                            </thead>

                            <tbody>
                                {result.members.map((member) => (
                                    <tr key={member.id}>
                                        <th scope="row">{member.name}</th>
                                        <td>{member.email}</td>
                                        <td>
                                            {member.roles
                                                .map((role) =>
                                                    role.replaceAll("-", " "),
                                                )
                                                .join(", ")}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </section>
            ) : (
                <section className="account-card">
                    <h2>Your business access</h2>
                    <p>
                        Contact your organization administrator for membership
                        changes. Member details are available to organization
                        administrators.
                    </p>
                </section>
            )}
        </AccountFrame>
    );
}
