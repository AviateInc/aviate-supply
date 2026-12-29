import { can } from "./auth/permissions";
import type { AccountSession } from "./auth/session";
import { sandboxOrdersEnabled } from "./sandbox-orders";
import { staplesReconciliationPath } from "./staples-reconciliation";
import { staplesCatalogPreviewPath } from "./staples-catalog-preview";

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
        ...(can(session, "sandbox-orders:read")
            ? [
                  {
                      href: staplesReconciliationPath,
                      label: "Staples reconciliation",
                  },
              ]
            : []),
        ...(can(session, "platform-status:read")
            ? [{ href: "/admin/platform-status", label: "Platform status" }]
            : []),
        ...(can(session, "catalog:read")
            ? [
                  {
                      href: staplesCatalogPreviewPath,
                      label: "Staples catalog preview",
                  },
              ]
            : []),
        ...(can(session, "finance:read")
            ? [{ href: "/admin/finance", label: "Finance" }]
            : []),
        ...(can(session, "analytics:read")
            ? [{ href: "/admin/analytics", label: "Analytics" }]
            : []),
    ];
}
