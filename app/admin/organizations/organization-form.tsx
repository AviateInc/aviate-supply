"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

export default function OrganizationForm({
    organizationId,
    member,
    requestId,
    allowAdministratorRole = true,
}: {
    organizationId?: string;
    member?: { email: string; role: string };
    requestId?: string;
    allowAdministratorRole?: boolean;
}) {
    const router = useRouter();
    const busy = useRef(false);
    const [pending, setPending] = useState(false);
    const [message, setMessage] = useState("");
    const [failed, setFailed] = useState(false);

    return (
        <form
            className="organization-form"
            onSubmit={async (event) => {
                event.preventDefault();
                if (busy.current) return;
                busy.current = true;

                setPending(true);
                setMessage("");
                setFailed(false);

                const form = event.currentTarget;
                const data = new FormData(form);
                const input = member
                    ? { action: "revoke", organizationId, ...member }
                    : organizationId
                      ? {
                            action: "grant",
                            organizationId,
                            email: data.get("email"),
                            role: data.get("role"),
                        }
                      : {
                            action: "create",
                            organizationId: requestId,
                            name: data.get("name"),
                            kind: data.get("kind"),
                            email: data.get("email"),
                        };

                try {
                    const response = await fetch(
                        allowAdministratorRole
                            ? "/api/admin/organizations"
                            : "/api/organizations/memberships",
                        {
                            method: "POST",
                            headers: { "content-type": "application/json" },
                            body: JSON.stringify(input),
                        },
                    );
                    const result = await response.json();

                    if (!response.ok) {
                        throw Error(
                            result.error || "Could not save the change.",
                        );
                    }

                    setMessage(
                        result.changed
                            ? "Change saved."
                            : "Already up to date.",
                    );

                    if (!organizationId) {
                        router.push(
                            "/admin/organizations/" + result.organizationId,
                        );
                    } else {
                        if (!member) form.reset();
                        router.refresh();
                    }
                } catch (error) {
                    setFailed(true);
                    setMessage(
                        error instanceof Error
                            ? error.message
                            : "Could not save the change.",
                    );
                } finally {
                    busy.current = false;
                    setPending(false);
                }
            }}
        >
            {!organizationId && (
                <>
                    <label>
                        Organization name
                        <input
                            name="name"
                            required
                            minLength={2}
                            maxLength={180}
                        />
                    </label>

                    <label>
                        Account type
                        <select name="kind">
                            <option value="customer">Customer</option>
                            <option value="buyer">Procurement buyer</option>
                        </select>
                    </label>
                </>
            )}

            {!member && (
                <>
                    <label>
                        {organizationId
                            ? "User email"
                            : "Initial administrator email"}
                        <input
                            name="email"
                            type="email"
                            required
                            maxLength={320}
                        />
                    </label>

                    {organizationId && (
                        <label>
                            Role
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
                    )}
                </>
            )}

            <button
                className="button navy"
                type="submit"
                disabled={pending}
                aria-label={
                    member
                        ? "Remove " + member.role + " from " + member.email
                        : undefined
                }
            >
                {pending
                    ? "Saving..."
                    : member
                      ? "Remove role"
                      : organizationId
                        ? "Assign role"
                        : "Create organization"}
            </button>
            <p role={failed ? "alert" : "status"}>{message}</p>
        </form>
    );
}
