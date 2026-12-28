import { z } from "zod";
import { pacificDateKey, reportDate } from "./reporting";

export const financePath = "/admin/finance";
export const financeExportPath = "/api/admin/finance/export";
export const financePageSize = 25;
export const financeExportLimit = 5000;
export const financeReports = ["orders", "products"] as const;
export type FinanceReport = (typeof financeReports)[number];

const dayMilliseconds = 86400_000;
const dateShift = (date: string, days: number) =>
    new Date(Date.parse(date) + days * dayMilliseconds)
        .toISOString()
        .slice(0, 10);

export function financeDates(now = new Date()) {
    const to = pacificDateKey(now);
    return { from: dateShift(to, -29), to };
}

const filterInput = z.object({
    from: reportDate,
    to: reportDate,
    supplier: z.enum(["all", "Grainger", "Staples"]),
    context: z.enum(["all", "organization", "unassigned"]).or(z.uuid()),
    view: z.enum(["all", "exceptions"]),
});

export class FinanceFilterError extends Error {}

export type FinanceFilters = Omit<z.infer<typeof filterInput>, "context"> & {
    context: "all" | "organization" | "unassigned";
    organizationId: string | null;
    previousFrom: string;
    previousTo: string;
    interval: "day" | "month";
    page: number;
};
export type FinanceParams = Record<string, string | string[] | undefined>;

export function financeFilters(
    params: FinanceParams,
    now = new Date(),
): FinanceFilters {
    const defaults = financeDates(now);
    const parsed = filterInput.safeParse({
        from: params.from ?? defaults.from,
        to: params.to ?? defaults.to,
        supplier: params.supplier ?? "all",
        context: params.context ?? "all",
        view: params.view ?? "all",
    });
    if (!parsed.success)
        throw new FinanceFilterError(
            "Enter valid dates, supplier, buying context, and order filters.",
        );
    const { from, to } = parsed.data;
    const length = (Date.parse(to) - Date.parse(from)) / dayMilliseconds + 1;
    if (length < 1 || length > 366)
        throw new FinanceFilterError(
            "Choose an inclusive date range of 1 to 366 days.",
        );
    const previousFrom = dateShift(from, -length);
    if (!reportDate.safeParse(previousFrom).success)
        throw new FinanceFilterError(
            "Choose a later start date so there is a previous period to compare.",
        );
    const requestedPage = Number(params.page);
    const { context } = parsed.data;
    const namedOrganization =
        context !== "all" &&
        context !== "organization" &&
        context !== "unassigned";
    return {
        ...parsed.data,
        context: namedOrganization ? "organization" : context,
        organizationId: namedOrganization ? context.toLowerCase() : null,
        previousFrom,
        previousTo: dateShift(from, -1),
        interval: length <= 31 ? "day" : "month",
        page:
            typeof params.page === "string" &&
            Number.isSafeInteger(requestedPage) &&
            requestedPage > 0
                ? Math.min(requestedPage, 10000)
                : 1,
    };
}

export function financeHref(
    filters: FinanceFilters,
    options: { report?: FinanceReport; page?: number } = {},
) {
    const { from, to, supplier, context, organizationId, view } = filters;
    const params = new URLSearchParams({
        from,
        to,
        supplier,
        context: organizationId ?? context,
        view,
    });
    if (options.report) {
        if (options.report === "products") params.delete("view");
        params.set("report", options.report);
        return `${financeExportPath}?${params}`;
    }
    if (options.page) params.set("page", String(options.page));
    return `${financePath}?${params}${options.page ? "#finance-orders" : ""}`;
}
