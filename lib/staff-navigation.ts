import { can } from "./auth/permissions";
import type { AccountSession } from "./auth/session";
import { sandboxOrdersEnabled } from "./sandbox-orders";

export function staffNavigation(session: AccountSession | null) {
    if (!can(session, "workspace:view")) return [];
    return [
        { href: "/admin", label: "Workspace overview" },
        ...(can(session, "organizations:read")
            ? [{ href: "/admin/organizations", label: "Organizations" }]
            : []),
        ...(sandboxOrdersEnabled() && can(session, "sandbox-orders:read")
            ? [{ href: "/admin/sandbox-orders", label: "Sandbox orders" }]
            : []),
        ...(can(session, "platform-status:read")
            ? [{ href: "/admin/platform-status", label: "Platform status" }]
            : []),
        ...(can(session, "finance:read")
            ? [{ href: "/admin/finance", label: "Finance" }]
            : []),
        ...(can(session, "analytics:read")
            ? [{ href: "/admin/analytics", label: "Analytics" }]
            : []),
    ];
}
