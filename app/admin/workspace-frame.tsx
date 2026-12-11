import Link from "next/link";
import AccountFrame from "../account-frame";
import type { AccountSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { sandboxOrdersEnabled } from "@/lib/sandbox-orders";

export default function WorkspaceFrame({
    session,
    children,
}: {
    session: AccountSession;
    children: React.ReactNode;
}) {
    return (
        <AccountFrame>
            <div className="workspace-layout">
                <aside
                    className="workspace-sidebar"
                    aria-label="Staff workspace"
                >
                    <span className="eyebrow dark">AVIATE OPERATIONS</span>

                    <nav aria-label="Administration">
                        <Link href="/admin">Workspace overview</Link>
                        {can(session, "organizations:read") && (
                            <Link href="/admin/organizations">
                                Organizations
                            </Link>
                        )}

                        {sandboxOrdersEnabled() &&
                            can(session, "sandbox-orders:read") && (
                                <Link href="/admin/sandbox-orders">
                                    Sandbox orders
                                </Link>
                            )}
                        {can(session, "platform-status:read") && (
                            <Link href="/admin/platform-status">
                                Platform status
                            </Link>
                        )}
                        <Link href="/account">Your account</Link>
                    </nav>
                    <p>Signed in as {session.user.name}</p>
                </aside>
                <div className="workspace-content">{children}</div>
            </div>
        </AccountFrame>
    );
}
