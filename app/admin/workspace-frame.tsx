import Link from "next/link";
import AccountFrame from "../account-frame";
import type { AccountSession } from "@/lib/auth/session";
import { staffNavigation } from "@/lib/staff-navigation";

export default function WorkspaceFrame({
    session,
    children,
    currentPath,
}: {
    session: AccountSession;
    children: React.ReactNode;
    currentPath?: string;
}) {
    const links = staffNavigation(session);
    return (
        <AccountFrame staffNavigation={links}>
            <div className="workspace-layout">
                <aside
                    className="workspace-sidebar"
                    aria-label="Staff workspace"
                >
                    <span className="eyebrow dark">AVIATE OPERATIONS</span>

                    <nav aria-label="Administration">
                        {links.map(({ href, label }) => (
                            <Link
                                key={href}
                                href={href}
                                aria-current={
                                    currentPath === href ? "page" : undefined
                                }
                            >
                                {label}
                            </Link>
                        ))}
                        <Link href="/account">Your account</Link>
                    </nav>
                    <p>Signed in as {session.user.name}</p>
                </aside>
                <div className="workspace-content">{children}</div>
            </div>
        </AccountFrame>
    );
}
