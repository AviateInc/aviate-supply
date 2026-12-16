import { z } from "zod";
import { db } from "./db";
import { AccessDenied } from "./auth/permissions";
import type { AccountSession, AuthDatabase } from "./auth/session";
import { orderTimeZone } from "./account-orders";
import { withPurchasingAccess } from "./auth/organization-access";

export const spendGroups = {
    department: "Department",
    user: "Purchaser",
    supplier: "Supplier",
    category: "Category",
    period: "Month",
} as const;
type Group = keyof typeof spendGroups;
type SpendQuery = { group: Group; from: string; to: string };
const day = z.iso.date().refine((value) => !value.startsWith("0000"));
const pacificDate = new Intl.DateTimeFormat("en-US", {
    timeZone: orderTimeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
});
export class InvalidSpendQuery extends Error {}

function dateKey(value: Date) {
    const parts = Object.fromEntries(
        pacificDate
            .formatToParts(value)
            .map(({ type, value }) => [type, value]),
    );
    return `${parts.year}-${parts.month}-${parts.day}`;
}

export function spendQuery(
    params: Record<string, string | string[] | undefined>,
    now = new Date(),
): SpendQuery {
    const to = params.to ?? dateKey(now);
    const from = params.from ?? `${dateKey(now).slice(0, 7)}-01`;
    const group = params.group ?? "department";
    if (typeof group !== "string" || !Object.hasOwn(spendGroups, group))
        throw new InvalidSpendQuery("Select a valid reporting group.");
    const dates = z.tuple([day, day]).safeParse([from, to]);
    if (!dates.success || dates.data[0] > dates.data[1])
        throw new InvalidSpendQuery("Enter a valid start and end date.");
    if (Date.parse(dates.data[1]) - Date.parse(dates.data[0]) > 366 * 86400_000)
        throw new InvalidSpendQuery("Choose a date range of one year or less.");
    return { group: group as Group, from: dates.data[0], to: dates.data[1] };
}

// Use accepted order-item prices. Classification comes from the matching
// approved requisition snapshot when the order has one.
const grouping: Record<Group, { key: string; label: string; joins?: string }> =
    {
        department: {
            key: "COALESCE(department.record->>'code','')",
            label: "COALESCE(department.record->>'code','Unclassified')",
            joins: `LEFT JOIN organization_requisition_orders linked ON linked.order_id=o.id
                LEFT JOIN organization_requisitions r ON r.id=linked.requisition_id
                LEFT JOIN LATERAL (SELECT value AS record FROM jsonb_array_elements(r.dimensions)
                                   WHERE value->>'kind'='department' LIMIT 1) department ON true`,
        },
        user: {
            key: "u.id::text",
            label: "u.display_name",
            joins: "JOIN app_users u ON u.id=d.user_id",
        },
        supplier: { key: "i.supplier", label: "i.supplier" },
        category: {
            key: "COALESCE(item.record->>'category','')",
            label: "COALESCE(item.record->>'category','Unclassified')",
            joins: `LEFT JOIN organization_requisition_orders linked ON linked.order_id=o.id
                LEFT JOIN organization_requisitions r ON r.id=linked.requisition_id
                LEFT JOIN LATERAL (SELECT value AS record FROM jsonb_array_elements(r.lines)
                                   WHERE value->>'sku'=i.sku_snapshot AND value->>'supplier'=i.supplier LIMIT 1) item ON true`,
        },
        period: {
            key: `to_char(o.created_at AT TIME ZONE '${orderTimeZone}','YYYY-MM')`,
            label: `to_char(o.created_at AT TIME ZONE '${orderTimeZone}','YYYY-MM')`,
        },
    };

type SpendRow = {
    key: string;
    label: string;
    orders: number;
    units: string;
    subtotalCents: string;
};

export async function organizationSpend(
    session: AccountSession | null,
    organizationId: string,
    params: Record<string, string | string[] | undefined>,
    exporting = false,
    database: AuthDatabase = db(),
) {
    return withPurchasingAccess(
        session,
        organizationId,
        false,
        async (client, _actor, roles, organizationName) => {
            if (!roles.includes("organization-admin")) throw new AccessDenied();
            const filters = spendQuery(params);
            const { key, label, joins = "" } = grouping[filters.group];
            const limit = exporting ? 5000 : 100;
            const { rows } = await client.query<SpendRow>(
                `SELECT ${key} AS key,${label} AS label,count(DISTINCT o.id)::int AS orders,
             sum(i.quantity)::text AS units,sum(i.quantity::bigint * i.unit_price_cents)::text AS "subtotalCents"
             FROM orders o JOIN sandbox_order_details d ON d.order_id=o.id JOIN order_items i ON i.order_id=o.id
             ${joins}
             WHERE o.organization_id=$1 AND o.is_sandbox AND o.status NOT IN ('cancelled','pending_approval')
             AND o.created_at >= ($2::date::timestamp AT TIME ZONE '${orderTimeZone}')
             AND o.created_at < (($3::date + 1)::timestamp AT TIME ZONE '${orderTimeZone}')
             GROUP BY ${key},${label} ORDER BY label,key LIMIT $4`,
                [organizationId, filters.from, filters.to, limit + 1],
            );
            return {
                organizationName,
                filters,
                rows: rows.slice(0, limit),
                truncated: rows.length > limit,
            };
        },
        database,
    );
}

function csvText(value: string) {
    const neutralized = /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(value)
        ? "'" + value
        : value;
    return `"${neutralized.replaceAll('"', '""')}"`;
}

export function spendUsd(cents: string) {
    const amount = BigInt(cents);
    return `${amount / 100n}.${String(amount % 100n).padStart(2, "0")}`;
}

export function spendCsv(filters: SpendQuery, rows: SpendRow[]) {
    return [
        [
            spendGroups[filters.group],
            "Orders",
            "Units",
            "Sandbox merchandise subtotal (USD)",
            "From (Pacific)",
            "To (Pacific)",
        ].join(","),
        ...rows.map((row) =>
            [
                csvText(row.label),
                row.orders,
                row.units,
                spendUsd(row.subtotalCents),
                filters.from,
                filters.to,
            ].join(","),
        ),
        "",
    ].join("\r\n");
}
