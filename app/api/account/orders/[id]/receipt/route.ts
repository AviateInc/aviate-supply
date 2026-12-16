import { currentAccount } from "@/lib/auth/session";
import { getAccountOrderReceipt } from "@/lib/account-orders";
import { sandboxReceiptHtml } from "@/lib/order-receipt";

const headers = {
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
};

export async function GET(
    _request: Request,
    { params }: { params: Promise<{ id: string }> },
) {
    try {
        const session = await currentAccount();
        if (!session)
            return Response.json(
                { error: "Sign in to download this receipt." },
                { headers, status: 401 },
            );
        const order = await getAccountOrderReceipt(session, (await params).id);
        if (!order)
            return Response.json(
                { error: "Order not found." },
                { headers, status: 404 },
            );
        return new Response(sandboxReceiptHtml(order), {
            headers: {
                ...headers,
                "Content-Type": "text/html; charset=utf-8",
                "Content-Disposition": `attachment; filename="aviate-sandbox-receipt-${order.id}.html"`,
                "Content-Security-Policy":
                    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
            },
        });
    } catch {
        return Response.json(
            { error: "Receipt download is temporarily unavailable." },
            { headers, status: 503 },
        );
    }
}
