export async function POST() {
    return new Response(
        '<?xml version="1.0"?><cXML><Response><Status code="501" text="Purchase order acceptance is not configured"/></Response></cXML>',
        { status: 501, headers: { "Content-Type": "application/xml" } },
    );
}
