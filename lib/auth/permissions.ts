import type { AccountSession } from "./session";

export const staffPermissions = {
    support: ["workspace:view", "organizations:read"],
    catalog: ["workspace:view", "catalog:read"],
    fulfillment: ["workspace:view", "orders:read"],
    finance: [
        "workspace:view",
        "finance:read",
        "finance:export",
        "analytics:read",
    ],
    "platform-admin": [
        "platform-status:read",
        "sandbox-orders:read",
        "sandbox-orders:create",
        "sandbox-orders:fulfill",
        "organizations:manage",
        "workspace:view",
        "organizations:read",
        "catalog:read",
        "orders:read",
        "finance:read",
        "finance:export",
        "analytics:read",
    ],
} as const;

export type Permission =
    (typeof staffPermissions)[keyof typeof staffPermissions][number];

export function can(session: AccountSession | null, permission: Permission) {
    return (
        session?.roles.some(
            (role) =>
                Object.prototype.hasOwnProperty.call(staffPermissions, role) &&
                (
                    staffPermissions[
                        role as keyof typeof staffPermissions
                    ] as readonly string[]
                ).includes(permission),
        ) === true
    );
}

export class AccessDenied extends Error {
    constructor() {
        super("Access denied");
    }
}

export function requirePermission(
    session: AccountSession | null,
    permission: Permission,
) {
    if (!can(session, permission)) throw new AccessDenied();
}
