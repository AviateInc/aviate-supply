import { punchoutSession } from "@/lib/punchout";

export async function GET() {
    const session = await punchoutSession();
    return Response.json(
        session ? { buyer: session.buyer_name, cartNamespace: session.id } : {},
        { headers: { "Cache-Control": "no-store" } },
    );
}
