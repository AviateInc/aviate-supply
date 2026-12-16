import { currentAccount } from "@/lib/auth/session";
import { AccessDenied } from "@/lib/auth/permissions";
import {
    InvalidSpendQuery,
    organizationSpend,
    spendCsv,
} from "@/lib/organization-spend";

const headers = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
};
const failure = (error: string, status: number) =>
    Response.json({ error }, { status, headers });

export async function GET(
    request: Request,
    { params }: { params: Promise<{ id: string }> },
) {
    try {
        const session = await currentAccount();
        if (!session)
            return failure("Sign in to export organization spend.", 401);
        const search = new URL(request.url).searchParams;
        const query = Object.fromEntries(
            [...new Set(search.keys())].map((key) => {
                const values = search.getAll(key);
                return [key, values.length === 1 ? values[0] : values];
            }),
        );
        const { id } = await params;
        const report = await organizationSpend(session, id, query, true);
        if (report.truncated)
            return failure(
                "The export is too large. Choose a shorter date range.",
                422,
            );
        return new Response(spendCsv(report.filters, report.rows), {
            headers: {
                ...headers,
                "Content-Type": "text/csv; charset=utf-8",
                "Content-Disposition": `attachment; filename="organization-spend-${report.filters.from}-${report.filters.to}.csv"`,
            },
        });
    } catch (error) {
        if (error instanceof AccessDenied)
            return failure("This report is unavailable for your account.", 403);
        if (error instanceof InvalidSpendQuery)
            return failure(error.message, 400);
        return failure("The spend export is temporarily unavailable.", 503);
    }
}
