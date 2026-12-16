import assert from "node:assert/strict";
import { test } from "node:test";
import { sandboxReceiptHtml } from "../lib/order-receipt";

test("sandbox receipt escapes stored product text and uses recorded quantities and prices", () => {
    const html = sandboxReceiptHtml({
        id: "a0000000-0000-4000-8000-000000000001",
        created_at: new Date("2026-12-15T06:30:00Z"),
        status: "fulfillment_pending",
        subtotal_cents: "1070",
        lines: [
            {
                id: "item",
                supplier: "Fixture & Supply",
                sku_snapshot: '<script>alert("fixture")</script>',
                description_snapshot: "Reusable <safety> glasses",
                uom_snapshot: "pair",
                quantity: 2,
                unit_price_cents: 535,
            },
        ],
    });
    assert.match(html, /December 14, 2026/);
    assert.match(html, /Reusable &lt;safety&gt; glasses/);
    assert.match(
        html,
        /&lt;script&gt;alert\(&quot;fixture&quot;\)&lt;\/script&gt;/,
    );
    assert.doesNotMatch(html, /<script>/);
    assert.match(html, /\$5\.35/);
    assert.match(html, /Merchandise subtotal \$10\.70 USD/);
    assert.match(html, /No payment was collected/);
});
