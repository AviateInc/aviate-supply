import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { currentAccount } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import WorkspaceFrame from "../workspace-frame";
import PerformanceCharts from "./performance-charts";

export const metadata = { title: "Analytics | Aviate Supply" };

export default async function AnalyticsPage() {
    const session = await currentAccount();
    if (!session) redirect("/sign-in?returnTo=%2Fadmin%2Fanalytics");
    if (!can(session, "analytics:read")) notFound();

    return (
        <WorkspaceFrame session={session} currentPath="/admin/analytics">
            <section className="account-intro">
                <h1>Analytics</h1>
                <p>Financial and inventory performance · Sample data</p>
                <Link className="purchasing-link" href="/admin/finance">
                    View recorded sandbox orders in Finance
                </Link>
            </section>
            <PerformanceCharts />
        </WorkspaceFrame>
    );
}
