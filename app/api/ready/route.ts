import { getPlatformStatus } from "@/lib/platform-status";

export const dynamic = "force-dynamic";

export async function GET() {
    const { status } = await getPlatformStatus();
    return Response.json(
        { status },
        {
            status: status === "unavailable" ? 503 : 200,
            headers: { "Cache-Control": "no-store" },
        },
    );
}
