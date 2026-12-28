# Finance workspace

Open **Admin → Finance** at `/admin/finance`. The Keycloak `finance` and `platform-admin` roles can view reports and export CSVs. The server checks the assigned permission and the actor’s enabled, verified account before reading reports or creating exports. Exports contain order references, organization names, product snapshots and amounts. They omit customer identities, addresses, private supplier notes and credentials.

## Reporting basis

- **Source** is durable USD sandbox order and order-item data. The report is available independently of the storefront catalog mode. Date filters use inclusive Pacific Time dates. The previous period has the same number of calendar days and ends the day before the selected period starts.
- **Merchandise subtotal** sums saved quantity times saved unit price for accepted and placed sandbox orders. **Placed orders** counts distinct orders in those states. **Average order subtotal** divides the merchandise subtotal by the placed order count, rounded to the nearest cent. Pending and cancelled order counts appear separately.
- **Filter by supplier** to count orders containing that supplier’s items and report the corresponding line amounts and units. Supplier order counts can overlap when an order contains multiple suppliers. The ledger retains both the recorded header subtotal and the subtotal of all lines so the original order can still be checked.
- **Filter by organization** under **Buying context**. Select one organization, all organization orders, orders without an organization, or all orders. The selection applies to current and prior period totals, dashboard breakdowns, Top Products and the Order Ledger. Both CSVs use the same selection, and the export audit records the selected organization ID.
- **Breakdowns** include the merchandise trend, supplier and buying context, and the top ten supplier SKUs by merchandise subtotal. The order ledger flags missing lines, differences between the recorded subtotal and all lines, and recorded supplier rejections. The exceptions filter applies to the ledger and its CSV.
- **CSV reports** include the complete filtered order or product results up to 5,000 rows. Larger requests ask for a narrower filter. Finance displays export errors on the page. Text fields are escaped and formula-like values are neutralized for spreadsheets. Successful report generation records the actor, filters, report type and row count. Downloads are private and never cached.

Payment captures, refunds, invoices, credits, actual tax and freight, cost, gross margin and live settlement reconciliation depend on their source integrations. Sandbox merchandise totals are operational reports for simulated orders.

## Sample analytics

**Admin → Analytics** has an example financial dashboard and inventory snapshot. Finance staff and platform administrators can view it from the staff sidebar or the header dropdown. The financial period selector updates the totals, sales and gross-profit chart, and order-volume chart. The inventory views compare stock on hand with targets by category and show how many sample SKUs are healthy, low, or out of stock. Each chart has a data table. The charts use fixed 2025 sample data and the page labels that scope. [Recharts responsive chart container](https://recharts.github.io/en-US/api/ResponsiveContainer/)

## Verification

- `npm run check` covers period alignment through daylight-saving changes, report math, grouped totals, access boundaries, exception detection, CSV escaping and the export audit.
- After `npm run build`, `npm run test:finance` uses disposable PostgreSQL and Chromium to check Finance, the Analytics charts and period controls, staff-only menu items, private downloads, and the export size limit.
