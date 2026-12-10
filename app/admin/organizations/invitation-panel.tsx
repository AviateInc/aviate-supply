"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

type Invitation = {
    id: string;
    email: string;
    role: string;
    expiresAt: string;
    status: string;
};

export default function InvitationPanel({
    organizationId,
    invitations,
    allowAdministratorRole = true,
}: {
    organizationId: string;
    invitations: Invitation[];
    allowAdministratorRole?: boolean;
}) {
    const router = useRouter();
    const busy = useRef(false);
    const [pending, setPending] = useState(false);
    const [url, setUrl] = useState("");
    const [message, setMessage] = useState("");

    async function send(input: unknown) {
        const response = await fetch(
            allowAdministratorRole
                ? "/api/admin/invitations"
                : "/api/organizations/invitations",
            {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify(input),
            },
        );
        const result = await response.json();

        if (!response.ok) {
            throw Error(result.error || "Could not save invitation.");
        }

        return result;
    }

    return (
        <section className="account-card">
            <h2>Invite a member</h2>
            <p>
                Create a link for a specific email address. The recipient must
                sign in with that verified email before accepting. Links expire
                after seven days.
            </p>

            <p>
                Email delivery is not configured yet. Copy and share the link
                with the recipient.
            </p>

            <form
                className="organization-form"
                onSubmit={async (event) => {
                    event.preventDefault();

                    if (busy.current) return;
                    busy.current = true;

                    setPending(true);
                    setMessage("");
                    setUrl("");

                    const form = event.currentTarget;
                    const data = new FormData(form);

                    try {
                        const result = await send({
                            action: "create",
                            organizationId,
                            email: data.get("email"),
                            role: data.get("role"),
                        });
                        setUrl(result.url);
                        setMessage(
                            "Invitation created. Copy the link now; it is only shown once.",
                        );
                        form.reset();
                        router.refresh();
                    } catch (error) {
                        setMessage(
                            error instanceof Error
                                ? error.message
                                : "Could not create invitation.",
                        );
                    } finally {
                        busy.current = false;
                        setPending(false);
                    }
                }}
            >
                <label>
                    Recipient email
                    <input type="email" name="email" required maxLength={320} />
                </label>

                <label>
                    Business role
                    <select name="role">
                        <option value="buyer">Buyer</option>
                        <option value="approver">Approver</option>
                        {allowAdministratorRole && (
                            <option value="organization-admin">
                                Organization administrator
                            </option>
                        )}
                    </select>
                </label>

                <button className="button navy" disabled={pending}>
                    Create invitation
                </button>
            </form>
            <p role="status">{message}</p>

            {url && (
                <div className="invitation-link">
                    <label>
                        Private invitation link
                        <input
                            readOnly
                            value={url}
                            onFocus={(event) => event.target.select()}
                        />
                    </label>

                    <button
                        className="button navy"
                        onClick={async () => {
                            try {
                                await navigator.clipboard.writeText(url);
                                setMessage("Invitation link copied.");
                            } catch {
                                setMessage(
                                    "Select the link and copy it manually.",
                                );
                            }
                        }}
                    >
                        Copy link
                    </button>
                </div>
            )}

            <h3>Recent invitations</h3>
            <p>Latest 25 invitations.</p>

            {invitations.length ? (
                <ul className="membership-list">
                    {invitations.map((invite) => (
                        <li key={invite.id}>
                            <strong>{invite.email}</strong>
                            <p>
                                {invite.role.replaceAll("-", " ")} /{" "}
                                {invite.status}
                            </p>

                            <p>
                                Expires{" "}
                                {invite.expiresAt
                                    .replace("T", " ")
                                    .slice(0, 19)}{" "}
                                UTC
                            </p>
                            {(invite.status === "Pending" ||
                                invite.status === "Unavailable") &&
                                (allowAdministratorRole ||
                                    invite.role !== "organization-admin") && (
                                    <button
                                        className="button navy"
                                        disabled={pending}
                                        onClick={async () => {
                                            if (busy.current) return;
                                            busy.current = true;
                                            setPending(true);
                                            setMessage("");

                                            try {
                                                await send({
                                                    action: "revoke",
                                                    organizationId,
                                                    id: invite.id,
                                                });
                                                setUrl("");
                                                setMessage(
                                                    "Invitation revoked.",
                                                );
                                                router.refresh();
                                            } catch (error) {
                                                setMessage(
                                                    error instanceof Error
                                                        ? error.message
                                                        : "Could not revoke invitation.",
                                                );
                                            } finally {
                                                busy.current = false;
                                                setPending(false);
                                            }
                                        }}
                                    >
                                        Revoke invitation
                                    </button>
                                )}
                        </li>
                    ))}
                </ul>
            ) : (
                <p>No invitations yet.</p>
            )}
        </section>
    );
}
