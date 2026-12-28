import { AccessDenied, requirePermission } from "./auth/permissions";
import type { AccountSession, AuthDatabase } from "./auth/session";
import { orderTimeZone, orderStatusLabels } from "./account-orders";
import { db } from "./db";
import { csvText, decimalUsd } from "./reporting";
import {
    financeExportLimit,
    FinanceFilterError,
    financePageSize,
    type FinanceFilters,
    type FinanceReport,
} from "./finance-filters";

type Query = Pick<AuthDatabase, "query">;
type Money = string;

type Metrics = {
    orders: number;
    merchandiseCents: Money;
    units: string;
    averageCents: Money | null;
};
type Overview = {
    current: Metrics;
    previous: Metrics;
    cancelled: number;
    pending: number;
    exceptions: number;
    trend: { date: string; orders: number; merchandiseCents: Money }[];
    suppliers: {
        supplier: string;
        orders: number;
        units: string;
        merchandiseCents: Money;
    }[];
    contexts: {
        context: "organization" | "unassigned";
        orders: number;
        merchandiseCents: Money;
    }[];
};
type Product = {
    supplier: string;
    sku: string;
    name: string;
    orders: number;
    units: string;
    merchandiseCents: Money;
};
type LedgerOrder = {
    id: string;
    createdAt: Date;
    organization: string | null;
    status: keyof typeof orderStatusLabels;
    subtotalCents: Money;
    lineCents: Money;
    scopedCents: Money;
    units: string;
    missingLines: boolean;
    subtotalMismatch: boolean;
    supplierRejected: boolean;
    hasWorkspaceDetail: boolean;
};

const placed = "status IN ('accepted','fulfillment_pending')";
const extendedPrice = "i.quantity::bigint * i.unit_price_cents";
const matchesSupplier = "($3::text IS NULL OR i.supplier=$3)";
const exception = "(missing_lines OR subtotal_mismatch OR supplier_rejected)";

// One row per matching order. The supplier filter affects line measures, while
// the all-line subtotal stays available to check the original order header.
const scope = `WITH order_scope AS MATERIALIZED (
    SELECT o.id,o.created_at,(o.created_at AT TIME ZONE '${orderTimeZone}')::date AS local_day,
           o.organization_id,o.status,o.subtotal_cents
    FROM orders o
    WHERE o.is_sandbox AND o.currency='USD'
      AND o.created_at >= ($1::date::timestamp AT TIME ZONE '${orderTimeZone}')
      AND o.created_at < (($2::date+1)::timestamp AT TIME ZONE '${orderTimeZone}')
      AND ($4='all' OR ($4='organization' AND o.organization_id IS NOT NULL)
                    OR ($4='unassigned' AND o.organization_id IS NULL))
      AND ($5::uuid IS NULL OR o.organization_id=$5)
      AND ($3::text IS NULL OR EXISTS (
          SELECT 1 FROM order_items i WHERE i.order_id=o.id AND i.supplier=$3))
), ledger AS MATERIALIZED (
    SELECT o.*,
           amounts.line_cents,amounts.scoped_cents,amounts.units,
           (amounts.line_count=0) AS missing_lines,
           (amounts.line_count>0 AND amounts.line_cents<>o.subtotal_cents) AS subtotal_mismatch,
           EXISTS (SELECT 1 FROM sandbox_fulfillment_events event WHERE event.order_id=o.id
                   AND event.status='rejected' AND ($3::text IS NULL OR event.supplier=$3)) AS supplier_rejected
    FROM order_scope o JOIN LATERAL (
        SELECT count(*) AS line_count,
               COALESCE(sum(${extendedPrice}),0) AS line_cents,
               COALESCE(sum(${extendedPrice}) FILTER (WHERE ${matchesSupplier}),0) AS scoped_cents,
               COALESCE(sum(i.quantity) FILTER (WHERE ${matchesSupplier}),0) AS units
        FROM order_items i WHERE i.order_id=o.id
    ) amounts ON true
)`;

const bindings = (
    { from, to, supplier, context, organizationId }: FinanceFilters,
    start = from,
) => [start, to, supplier === "all" ? null : supplier, context, organizationId];

async function withFinanceAccess<T>(
    session: AccountSession | null,
    write: boolean,
    database: AuthDatabase,
    filters: FinanceFilters,
    run: (client: Query, actor: string) => Promise<T>,
) {
    requirePermission(session, write ? "finance:export" : "finance:read");
    if (!session) throw new AccessDenied();
    const actor = session.user.id;
    const client = await database.connect();
    try {
        await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
        const user = await client.query(
            "SELECT id FROM app_users WHERE id=$1 AND disabled_at IS NULL AND email_verified FOR SHARE",
            [actor],
        );
        if (!user.rows.length) throw new AccessDenied();
        if (filters.organizationId) {
            const organization = await client.query(
                "SELECT id FROM organizations WHERE id=$1",
                [filters.organizationId],
            );
            if (!organization.rows.length)
                throw new FinanceFilterError(
                    "Choose an existing organization.",
                );
        }
        const result = await run(client, actor);
        await client.query("COMMIT");
        return result;
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

const measures = `count(*)::int AS orders,COALESCE(sum(scoped_cents),0)::text AS "merchandiseCents",
    COALESCE(sum(units),0)::text AS units,round(avg(scoped_cents),0)::text AS "averageCents"`;

async function overview(client: Query, filters: FinanceFilters) {
    const {
        rows: [result],
    } = await client.query<Overview>(
        `${scope}, current_orders AS (SELECT * FROM ledger WHERE local_day >= $6::date),
         source_trend AS (
            SELECT date_trunc($7,local_day::timestamp) AS bucket,count(*)::int AS orders,sum(scoped_cents)::text AS cents
            FROM current_orders WHERE ${placed} GROUP BY bucket
         ), buckets AS (
            SELECT generate_series(date_trunc($7,$6::date::timestamp),date_trunc($7,$2::date::timestamp),
                CASE WHEN $7='day' THEN interval '1 day' ELSE interval '1 month' END) AS bucket
         ), supplier_totals AS (
            SELECT i.supplier,count(DISTINCT o.id)::int AS orders,sum(i.quantity)::text AS units,
                   sum(${extendedPrice})::text AS "merchandiseCents"
            FROM current_orders o JOIN order_items i ON i.order_id=o.id
            WHERE ${placed} AND ${matchesSupplier} GROUP BY i.supplier
         ), context_totals AS (
            SELECT CASE WHEN organization_id IS NULL THEN 'unassigned' ELSE 'organization' END AS context,
                   count(*)::int AS orders,sum(scoped_cents)::text AS "merchandiseCents"
            FROM current_orders WHERE ${placed} GROUP BY context
         ) SELECT
         (SELECT row_to_json(a) FROM (SELECT ${measures} FROM current_orders WHERE ${placed}) a) AS current,
         (SELECT row_to_json(a) FROM (SELECT ${measures} FROM ledger WHERE local_day < $6::date AND ${placed}) a) AS previous,
         count(*) FILTER (WHERE status='cancelled')::int AS cancelled,
         count(*) FILTER (WHERE status='pending_approval')::int AS pending,
         count(*) FILTER (WHERE ${exception})::int AS exceptions,
         (SELECT jsonb_agg(jsonb_build_object('date',to_char(b.bucket,'YYYY-MM-DD'),'orders',COALESCE(t.orders,0),
                   'merchandiseCents',COALESCE(t.cents,'0')) ORDER BY b.bucket)
            FROM buckets b LEFT JOIN source_trend t USING(bucket)) AS trend,
         COALESCE((SELECT jsonb_agg(s ORDER BY s."merchandiseCents"::numeric DESC,s.supplier) FROM supplier_totals s),'[]') AS suppliers,
         COALESCE((SELECT jsonb_agg(c ORDER BY c.context) FROM context_totals c),'[]') AS contexts
         FROM current_orders`,
        [
            ...bindings(filters, filters.previousFrom),
            filters.from,
            filters.interval,
        ],
    );
    return result;
}

async function products(client: Query, filters: FinanceFilters, limit: number) {
    return (
        await client.query<Product>(
            `${scope} SELECT i.supplier,i.sku_snapshot AS sku,max(i.description_snapshot) AS name,
             count(DISTINCT o.id)::int AS orders,sum(i.quantity)::text AS units,sum(${extendedPrice})::text AS "merchandiseCents"
         FROM order_scope o JOIN order_items i ON i.order_id=o.id
         WHERE ${placed} AND ${matchesSupplier}
         GROUP BY i.supplier,i.sku_snapshot ORDER BY sum(${extendedPrice}) DESC,i.supplier,i.sku_snapshot LIMIT $6`,
            [...bindings(filters), limit],
        )
    ).rows;
}

async function ledgerOrders(
    client: Query,
    filters: FinanceFilters,
    limit: number,
    offset = 0,
) {
    return (
        await client.query<LedgerOrder>(
            `${scope} SELECT l.id,l.created_at AS "createdAt",g.name AS organization,l.status,l.subtotal_cents::text AS "subtotalCents",
            l.line_cents::text AS "lineCents",l.scoped_cents::text AS "scopedCents",l.units::text AS units,
            l.missing_lines AS "missingLines",l.subtotal_mismatch AS "subtotalMismatch",l.supplier_rejected AS "supplierRejected",
            EXISTS (SELECT 1 FROM sandbox_order_details d WHERE d.order_id=l.id) AS "hasWorkspaceDetail"
         FROM ledger l LEFT JOIN organizations g ON g.id=l.organization_id
         WHERE NOT $6::boolean OR ${exception}
         ORDER BY l.created_at DESC,l.id DESC LIMIT $7 OFFSET $8`,
            [
                ...bindings(filters),
                filters.view === "exceptions",
                limit,
                offset,
            ],
        )
    ).rows;
}

export function financeExceptionLabels(
    order: Pick<
        LedgerOrder,
        "missingLines" | "subtotalMismatch" | "supplierRejected"
    >,
) {
    return [
        order.missingLines ? "Missing order lines" : "",
        order.subtotalMismatch ? "Subtotal mismatch" : "",
        order.supplierRejected ? "Supplier rejection" : "",
    ].filter(Boolean);
}

export async function readFinance(
    session: AccountSession | null,
    filters: FinanceFilters,
    database: AuthDatabase = db(),
) {
    return withFinanceAccess(
        session,
        false,
        database,
        filters,
        async (client) => {
            const { rows: organizations } = await client.query<{
                id: string;
                name: string;
                duplicate: boolean;
            }>(
                `SELECT id,name,count(*) OVER (PARTITION BY name)>1 AS duplicate
             FROM organizations ORDER BY lower(name),name,id`,
            );
            const summary = await overview(client, filters);
            const leaders = await products(client, filters, 10);
            const rows = await ledgerOrders(
                client,
                filters,
                financePageSize + 1,
                (filters.page - 1) * financePageSize,
            );
            return {
                summary,
                organizations,
                products: leaders,
                orders: rows.slice(0, financePageSize),
                hasNext: rows.length > financePageSize && filters.page < 10000,
            };
        },
    );
}

export class FinanceExportTooLarge extends Error {}

const orderTime = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: orderTimeZone,
});

function orderCsv(rows: LedgerOrder[], supplier: FinanceFilters["supplier"]) {
    return [
        [
            "Sandbox order ID",
            "Placed UTC",
            "Placed Pacific Time",
            "Organization",
            "Status",
            "Recorded order subtotal (USD)",
            "All lines subtotal (USD)",
            `${supplier === "all" ? "Reported" : supplier} merchandise (USD)`,
            "Reported units",
            "Exceptions",
        ].join(","),
        ...rows.map((order) =>
            [
                order.id,
                order.createdAt.toISOString(),
                csvText(orderTime.format(order.createdAt)),
                csvText(order.organization ?? ""),
                csvText(orderStatusLabels[order.status]),
                decimalUsd(order.subtotalCents),
                decimalUsd(order.lineCents),
                decimalUsd(order.scopedCents),
                order.units,
                csvText(financeExceptionLabels(order).join(" | ")),
            ].join(","),
        ),
    ];
}

function productCsv(rows: Product[]) {
    return [
        "Supplier,SKU,Product,Placed orders,Units,Sandbox merchandise subtotal (USD)",
        ...rows.map((product) =>
            [
                csvText(product.supplier),
                csvText(product.sku),
                csvText(product.name),
                product.orders,
                product.units,
                decimalUsd(product.merchandiseCents),
            ].join(","),
        ),
    ];
}

export function exportFinance(
    session: AccountSession | null,
    filters: FinanceFilters,
    report: FinanceReport,
    database: AuthDatabase = db(),
) {
    return withFinanceAccess(
        session,
        true,
        database,
        filters,
        async (client, actor) => {
            const limit = financeExportLimit + 1;
            const lines =
                report === "orders"
                    ? orderCsv(
                          await ledgerOrders(client, filters, limit),
                          filters.supplier,
                      )
                    : productCsv(await products(client, filters, limit));
            const count = lines.length - 1;
            if (count > financeExportLimit)
                throw new FinanceExportTooLarge(
                    "This report exceeds 5,000 rows. Choose a shorter date range or a narrower filter.",
                );
            const { from, to, supplier, context, organizationId, view } =
                filters;
            await client.query(
                "INSERT INTO finance_export_events(actor_id,report,filters,row_count) VALUES ($1,$2,$3,$4)",
                [
                    actor,
                    report,
                    {
                        from,
                        to,
                        supplier,
                        context,
                        organizationId,
                        view: report === "orders" ? view : "all",
                    },
                    count,
                ],
            );
            return [...lines, ""].join("\r\n");
        },
    );
}
