import { listInvitations } from "@/lib/invitations";
import InvitationPanel from "../invitation-panel";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { currentAccount } from "@/lib/auth/session";
import { AccessDenied, can } from "@/lib/auth/permissions";
import { managedOrganization } from "@/lib/organization-management";
import WorkspaceFrame from "../../workspace-frame";
import AccountFrame from "../../../account-frame";
import OrganizationForm from "../organization-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Manage organization | Aviate Supply" };

export default async function Organization({
    params,
}: {
    params: Promise<{ id: string }>;
}) {
    const session = await currentAccount();

    if (!session) redirect("/sign-in?returnTo=%2Fadmin%2Forganizations");
    if (!can(session, "organizations:manage")) {
        return (
            <AccountFrame>
                <h1>Platform administrator access required</h1>
                <Link href="/account">Return to your account</Link>
            </AccountFrame>
        );
    }

    let result;

    try {
        result = await managedOrganization(session, (await params).id);
    } catch (error) {
        if (error instanceof AccessDenied) notFound();
        throw error;
    }

    const invitationData = await listInvitations(
        session,
        result.organization.id,
    );
    return (
        <WorkspaceFrame session={session}>
            <Link href="/admin/organizations">All organizations</Link>

            <section className="account-intro">
                <span className="eyebrow dark">BUSINESS ACCOUNT</span>
                <h1>{result.organization.name}</h1>
                <p>Manage purchasing roles for this organization.</p>
            </section>

            <section className="account-card">
                <h2>Assign a role</h2>
                <p>
                    Use the email of an active user who has already signed in to
                    Aviate Supply. Multiple roles may be assigned to one person.
                </p>
                <OrganizationForm organizationId={result.organization.id} />
            </section>

            <InvitationPanel
                organizationId={result.organization.id}
                invitations={invitationData.invitations.map((invite) => ({
                    ...invite,
                    expiresAt: invite.expires_at.toISOString(),
                }))}
            />
            <section className="account-card">
                <h2>Invitation activity</h2>
                <p>Latest 25 invitation events.</p>
                {invitationData.events.length ? (
                    <ul className="membership-list">
                        {invitationData.events.map((event) => (
                            <li key={event.id}>
                                <strong>{event.actor}</strong>
                                <p>
                                    {event.action}: {event.email}
                                </p>
                                <time dateTime={event.created_at.toISOString()}>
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
            <section className="account-card">
                <h2>Members{result.hasMore ? " (first 100)" : ""}</h2>

                {result.members.length ? (
                    <ul className="membership-list">
                        {result.members.map((member) => (
                            <li key={member.id}>
                                <strong>{member.name}</strong>
                                <p>
                                    {member.email}
                                    {member.disabled
                                        ? " (account disabled)"
                                        : ""}
                                </p>

                                {member.roles.map((role) => (
                                    <div
                                        className="organization-role"
                                        key={role}
                                    >
                                        <span>{role.replaceAll("-", " ")}</span>
                                        {
                                            <OrganizationForm
                                                organizationId={
                                                    result.organization.id
                                                }
                                                member={{
                                                    email: member.email,
                                                    role,
                                                }}
                                            />
                                        }
                                    </div>
                                ))}
                            </li>
                        ))}
                    </ul>
                ) : (
                    <p>No members have been assigned.</p>
                )}
            </section>

            <section className="account-card">
                <h2>Recent changes</h2>
                <p>Latest 25 changes, newest first.</p>

                {result.events.length ? (
                    <ul className="membership-list">
                        {result.events.map((event) => (
                            <li key={event.id}>
                                <strong>{event.actor}</strong>
                                <p>
                                    {event.action.replaceAll("-", " ")}:{" "}
                                    {event.target} (
                                    {event.role.replaceAll("-", " ")})
                                </p>

                                <time dateTime={event.created_at.toISOString()}>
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
                    <p>No recorded changes yet.</p>
                )}
            </section>
        </WorkspaceFrame>
    );
}
