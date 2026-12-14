import { notFound, redirect } from "next/navigation";
import { can } from "@/lib/auth/permissions";
import { currentAccount } from "@/lib/auth/session";
import { getPlatformStatus } from "@/lib/platform-status";
import WorkspaceFrame from "../workspace-frame";

export const metadata = { title: "Platform status | Aviate Supply" };
export const dynamic = "force-dynamic";

const dependencyNames = [
    ["postgres", "PostgreSQL"],
    ["redis", "Redis"],
    ["keycloak", "Keycloak"],
] as const;
const statusLabels = {
    ready: "Ready",
    degraded: "Degraded",
    unavailable: "Unavailable",
    available: "Available",
    "not configured": "Not configured",
} as const;
const pacificDate = new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "medium",
    timeZone: "America/Los_Angeles",
});

export default async function PlatformStatus() {
    const session = await currentAccount();
    if (!session) redirect("/sign-in?returnTo=%2Fadmin%2Fplatform-status");
    if (!can(session, "platform-status:read")) notFound();

    const { status, dependencies, checkedAt } = await getPlatformStatus();
    return (
        <WorkspaceFrame session={session}>
            <section className="account-intro">
                <h1>Platform status</h1>
                <p>
                    Application readiness{" "}
                    <strong>{statusLabels[status]}</strong>
                </p>
                <p>
                    Last checked{" "}
                    <time dateTime={checkedAt.toISOString()}>
                        {pacificDate.format(checkedAt)} PT
                    </time>
                </p>
            </section>
            <section className="account-card">
                <div className="workspace-table">
                    <table>
                        <caption>Service dependencies</caption>
                        <thead>
                            <tr>
                                <th scope="col">Service</th>
                                <th scope="col">Status</th>
                            </tr>
                        </thead>
                        <tbody>
                            {dependencyNames.map(([key, label]) => (
                                <tr key={key}>
                                    <th scope="row">{label}</th>
                                    <td>{statusLabels[dependencies[key]]}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </section>
        </WorkspaceFrame>
    );
}
