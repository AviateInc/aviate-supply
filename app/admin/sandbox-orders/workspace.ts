import { notFound, redirect } from "next/navigation";
import { can } from "@/lib/auth/permissions";
import { currentAccount } from "@/lib/auth/session";
import { sandboxOrdersEnabled } from "@/lib/sandbox-orders";

export const sandboxOrdersPath = "/admin/sandbox-orders";

export async function sandboxOrdersSession() {
    if (!sandboxOrdersEnabled()) notFound();
    const session = await currentAccount();
    if (!session)
        redirect("/sign-in?returnTo=" + encodeURIComponent(sandboxOrdersPath));
    if (!can(session, "sandbox-orders:read")) notFound();
    return session;
}

export const sandboxDate = new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
});
