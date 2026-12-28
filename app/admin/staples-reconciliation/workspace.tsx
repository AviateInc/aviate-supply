import { notFound, redirect } from "next/navigation";
import { AccessDenied, can } from "@/lib/auth/permissions";
import { currentAccount } from "@/lib/auth/session";
import {
    listStaplesAttempts,
    staplesReconciliationPath,
    staplesReviewReasons,
} from "@/lib/staples-reconciliation";
import { orderTimeZone } from "@/lib/account-orders";

export async function staplesWorkspaceSession() {
    const session = await currentAccount();
    if (!session)
        redirect(
            "/sign-in?returnTo=" +
                encodeURIComponent(staplesReconciliationPath),
        );
    if (!can(session, "sandbox-orders:read")) notFound();
    return session;
}

export function handleStaplesAccess(error: unknown): never {
    if (error instanceof AccessDenied) notFound();
    throw error;
}

const date = new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: orderTimeZone,
});

export function StaplesTime({ value }: { value: string | Date }) {
    const time = new Date(value);
    return <time dateTime={time.toISOString()}>{date.format(time)} PT</time>;
}

type Attempt = Awaited<
    ReturnType<typeof listStaplesAttempts>
>["attempts"][number];
const status = {
    sending: "Sending",
    received: "Technical receipt recorded",
    needs_review: "Needs review",
};

export function AttemptStatus({ attempt }: { attempt: Attempt }) {
    const reasons = staplesReviewReasons(attempt);
    return (
        <>
            <strong>{status[attempt.status]}</strong>
            {reasons.length > 0 && (
                <ul>
                    {reasons.map((reason) => (
                        <li key={reason}>{reason}</li>
                    ))}
                </ul>
            )}
        </>
    );
}
