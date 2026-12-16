import OrganizationForm from "../../../admin/organizations/organization-form";
import InvitationPanel from "../../../admin/organizations/invitation-panel";
import { listInvitations } from "@/lib/invitations";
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

    let invitationData;
    if (result.organization.roles.includes("organization-admin")) {
        try {
            invitationData = await listInvitations(
                session,
                result.organization.id,
            );
        } catch (error) {
            if (error instanceof AccessDenied) notFound();
            throw error;
        }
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
            <section className="account-card">
                <h2>Purchasing workspace</h2>
                <p>
                    Review requisitions, approvals, and purchasing activity for
                    this organization.
                </p>
                <Link
                    className="button navy"
                    href={`/account/organizations/${result.organization.id}/purchasing`}
                >
                    Open purchasing workspace
                </Link>
            </section>

            {invitationData && (
                <>
                    <section className="account-card">
                        <h2>Manage purchasing roles</h2>
                        <p>
                            Assign buyer and approver access to existing users
                            in this organization. Contact a platform
                            administrator for changes to organization
                            administrators.
                        </p>
                        <OrganizationForm
                            organizationId={result.organization.id}
                            allowAdministratorRole={false}
                        />
                    </section>
                    <InvitationPanel
                        organizationId={result.organization.id}
                        allowAdministratorRole={false}
                        invitations={invitationData.invitations.map(
                            (invite) => ({
                                ...invite,
                                expiresAt: invite.expires_at.toISOString(),
                            }),
                        )}
                    />
                    <section className="account-card">
                        <h2>Invitation activity</h2>
                        <p>Latest 25 events for this organization.</p>
                        {invitationData.events.length ? (
                            <ul className="membership-list">
                                {invitationData.events.map((event) => (
                                    <li key={event.id}>
                                        <strong>{event.actor}</strong>
                                        <p>
                                            {event.action}: {event.email}
                                        </p>
                                        <time
                                            dateTime={event.created_at.toISOString()}
                                        >
                                            {event.created_at
                                                .toISOString()
                                                .replace("T", " ")
                                                .slice(0, 19)}{" "}
                                            UTC
                                        </time>
                                    </li>
                                ))}
                            </ul>
                        ) : (
                            <p>No invitation activity yet.</p>
                        )}
                    </section>
                </>
            )}
            {result.organization.roles.includes("organization-admin") ? (
                <section className="account-card">
                    <h2>Organization members</h2>
                    <p>Members with access to this business account.</p>

                    <div className="workspace-table">
                        <table>
                            <caption>
                                Current members
                                {result.hasMoreMembers
                                    ? " - first 100 shown"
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
                                            {member.roles
                                                .filter(
                                                    (role) =>
                                                        role === "buyer" ||
                                                        role === "approver",
                                                )
                                                .map((role) => (
                                                    <OrganizationForm
                                                        key={role}
                                                        organizationId={
                                                            result.organization
                                                                .id
                                                        }
                                                        allowAdministratorRole={
                                                            false
                                                        }
                                                        member={{
                                                            email: member.email,
                                                            role,
                                                        }}
                                                    />
                                                ))}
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
