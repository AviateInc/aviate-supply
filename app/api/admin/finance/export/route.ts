import { AccessDenied, requirePermission } from "@/lib/auth/permissions";
import { currentAccount } from "@/lib/auth/session";
import { exportFinance, FinanceExportTooLarge } from "@/lib/finance";
import { financeFilters, FinanceFilterError } from "@/lib/finance-filters";

const headers = {
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
};
const failure = (error: string, status: number) =>
    new Response(error, {
        status,
        headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" },
    });

export async function GET(request: Request) {
    try {
        const session = await currentAccount();
        if (!session)
            return failure("Sign in to download finance reports.", 401);
        requirePermission(session, "finance:export");
        const search = new URL(request.url).searchParams;
        const report = search.get("report");
        if (
            (report !== "orders" && report !== "products") ||
            search.getAll("report").length !== 1
        )
            return failure("Choose an order or product report.", 400);
        const params = Object.fromEntries(
            [...new Set(search.keys())].map((key) => {
                const values = search.getAll(key);
                return [key, values.length === 1 ? values[0] : values];
            }),
        );
        const filters = financeFilters(params);
        const csv = await exportFinance(session, filters, report);
        return new Response(csv, {
            headers: {
                ...headers,
                "Content-Type": "text/csv; charset=utf-8",
                "Content-Disposition": `attachment; filename="aviate-sandbox-${report}-${filters.from}-${filters.to}.csv"`,
            },
        });
    } catch (error) {
        if (error instanceof AccessDenied)
            return failure("Finance export access is required.", 403);
        if (error instanceof FinanceFilterError)
            return failure(error.message, 400);
        if (error instanceof FinanceExportTooLarge)
            return failure(error.message, 422);
        return failure("Finance exports are temporarily unavailable.", 503);
    }
}
