import { orderTimeZone, type getAccountOrderReceipt } from "./account-orders";
import { escapeXml } from "./cxml";
import { money } from "./products";

const date = new Intl.DateTimeFormat("en-US", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: orderTimeZone,
});

export function sandboxReceiptHtml(
    order: NonNullable<Awaited<ReturnType<typeof getAccountOrderReceipt>>>,
) {
    const rows = order.lines
        .map(
            (line) => `<tr>
        <th scope="row">${escapeXml(line.description_snapshot)}<br><small>${escapeXml(line.sku_snapshot)}</small></th>
        <td>${escapeXml(line.supplier)}</td>
        <td>${line.quantity} ${escapeXml(line.uom_snapshot)}</td>
        <td>${money(line.unit_price_cents)}</td>
        <td>${money(line.unit_price_cents * line.quantity)}</td>
    </tr>`,
        )
        .join("");
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Aviate Supply sandbox receipt</title>
<style>
    body{margin:2rem auto;padding:0 1rem;max-width:54rem;color:#142b3b;background:#fff;font:1rem/1.5 system-ui,sans-serif}
    h1{margin-bottom:.5rem} small{font-size:.85em} dd{margin:0 0 .5rem;overflow-wrap:anywhere}
    table{width:100%;border-collapse:collapse;min-width:34rem} th,td{padding:.55rem;text-align:left;border-bottom:1px solid #ccd4d8}
    caption{text-align:left;font-weight:bold} .order-lines{overflow:auto} tbody tr{break-inside:avoid}
    @media print{body{max-width:none;margin:0;padding:0} table{min-width:0}}
</style>
</head>
<body>
<main>
<p>Aviate Supply</p><h1>Sandbox order receipt</h1>
<p>This receipt records a simulated order. No payment was collected.</p>
<dl><dt>Order number</dt><dd>${escapeXml(order.id)}</dd><dt>Order placed</dt>
<dd><time datetime="${order.created_at.toISOString()}">${escapeXml(date.format(order.created_at))} PT</time></dd></dl>
<div class="order-lines" role="region" aria-label="Receipt items" tabindex="0">
<table><caption>Items at the time of order</caption>
<thead><tr><th scope="col">Item</th><th scope="col">Supplier</th><th scope="col">Quantity</th><th scope="col">Unit price</th><th scope="col">Line total</th></tr></thead>
<tbody>${rows}</tbody></table></div>
<p><strong>Merchandise subtotal ${money(Number(order.subtotal_cents))} USD</strong></p>
</main></body></html>`;
}
