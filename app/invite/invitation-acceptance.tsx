"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

export default function InvitationAcceptance() {
    const router = useRouter();
    const tokenRef = useRef<string | null>(null);
    const [ready, setReady] = useState(false);
    const [name, setName] = useState<string | null>(null);
    const [message, setMessage] = useState("");
    const [pending, setPending] = useState(false);
    const [details, setDetails] = useState<{
        organization: string;
        role: string;
        alreadyAccepted: boolean;
    } | null>(null);

    const busy = useRef(false);

    useEffect(() => {
        let active = true;
        const fragment = window.location.hash.slice(1);

        if (fragment) {
            tokenRef.current = fragment;
            window.history.replaceState(
                null,
                "",
                window.location.pathname + window.location.search,
            );
        }

        async function prepare() {
            try {
                if (tokenRef.current) {
                    const response = await fetch("/api/invitations", {
                        method: "POST",
                        headers: { "content-type": "application/json" },
                        body: JSON.stringify({
                            action: "remember",
                            token: tokenRef.current,
                        }),
                    });

                    if (!response.ok)
                        throw Error(
                            "This invitation link is invalid or unavailable.",
                        );
                }

                const response = await fetch("/api/auth/session", {
                    cache: "no-store",
                });

                if (!response.ok)
                    throw Error("Account access is temporarily unavailable.");

                const session = await response.json();

                if (active) {
                    tokenRef.current = null;
                    setName(session.authenticated ? session.user.name : null);
                    setReady(true);

                    if (session.authenticated) {
                        const preview = await fetch("/api/invitations", {
                            method: "POST",
                            headers: { "content-type": "application/json" },
                            body: JSON.stringify({ action: "preview" }),
                        });
                        const information = await preview.json();

                        if (!preview.ok)
                            throw Error(
                                information.error ||
                                    "Could not open invitation.",
                            );
                        if (active) setDetails(information);
                    }
                }
            } catch (error) {
                if (active)
                    setMessage(
                        error instanceof Error
                            ? error.message
                            : "Could not open invitation.",
                    );
            }
        }

        void prepare();
        return () => {
            active = false;
        };
    }, []);

    return (
        <section className="account-card">
            <h2>Connect your organization</h2>
            {!ready && !message && (
                <p role="status">Preparing your invitation...</p>
            )}
            {ready &&
                (name ? (
                    <>
                        <p>Signed in as {name}.</p>
                        {details && (
                            <p>
                                You are invited to{" "}
                                <strong>{details.organization}</strong> as{" "}
                                {details.role.replaceAll("-", " ")}.
                            </p>
                        )}

                        <button
                            className="button gold"
                            disabled={pending || !details}
                            onClick={async () => {
                                if (busy.current) return;
                                busy.current = true;
                                setPending(true);
                                setMessage("");

                                try {
                                    const response = await fetch(
                                        "/api/invitations",
                                        {
                                            method: "POST",
                                            headers: {
                                                "content-type":
                                                    "application/json",
                                            },
                                            body: JSON.stringify({
                                                action: "accept",
                                            }),
                                        },
                                    );
                                    const result = await response.json();

                                    if (!response.ok)
                                        throw Error(
                                            result.error ||
                                                "Could not accept invitation.",
                                        );
                                    router.push(
                                        "/account/organizations/" +
                                            result.organizationId,
                                    );
                                    router.refresh();
                                } catch (error) {
                                    setMessage(
                                        error instanceof Error
                                            ? error.message
                                            : "Could not accept invitation.",
                                    );
                                } finally {
                                    busy.current = false;
                                    setPending(false);
                                }
                            }}
                        >
                            {pending ? "Connecting..." : "Accept invitation"}
                        </button>
                        <p>
                            If this is the wrong account, sign out and reopen
                            your invitation link.
                        </p>

                        <form method="post" action="/api/auth/logout">
                            <button className="account-sign-out" type="submit">
                                Sign out to switch accounts
                            </button>
                        </form>
                    </>
                ) : (
                    <>
                        <p>
                            New users need an Aviate Supply identity account
                            before accepting. Contact your administrator if you
                            do not have one.
                        </p>

                        <Link
                            className="button navy"
                            href="/sign-in?returnTo=%2Finvite"
                        >
                            Sign in to continue
                        </Link>
                    </>
                ))}

            <p role="status">{message}</p>
        </section>
    );
}
