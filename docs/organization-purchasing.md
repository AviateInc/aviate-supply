# Organization purchasing

Open **Your Account → Business accounts → Purchasing workspace** for an organization. Access requires an enabled, verified membership in that organization.

- **Organization administrators** can manage departments, locations, and cost centers by code and name and archive them when they are no longer in use. The purchasing policy sets one merchandise subtotal limit per requisition and one default approver for the organization. The approver must have an active approver membership. Existing submissions keep their assigned approver until an administrator records a reassignment with a reason.
- **Buyers** submit from their saved cart using current organization pricing. Select the applicable classifications and review the merchandise subtotal. Submission checks the cart revision, each line price, quantity, availability, and current policy on the server. It preserves the reviewed lines, classifications and limit without modifying the cart. A rejected request can be resubmitted as a new version using the current cart.
- **Approvers** see requisitions assigned to them. Only the assigned approver can approve or reject, even when someone has multiple organization roles. The buyer cannot approve their own purchase. Rejection requires a reason. The original submission, reassignment and decision history remain available to permitted roles.
- **Checkout** for an organization with a purchasing policy requires an unused approval for the buyer, organization, catalog mode and exact cart lines and prices. Checkout checks the current limit again. Approval by itself creates no order. Sandbox order confirmation records the requisition and order together in one transaction. A personal checkout follows the account’s separate personal flow.

## Overview and data scope

The overview counts open, approved and rejected requisitions, requests awaiting the viewer’s approval and requests assigned to someone who no longer has approval access. It also shows recent sandbox orders, total recorded sandbox merchandise subtotal excluding pending or cancelled orders, and sandbox orders with a supplier rejection. Organization administrators see organization-wide figures. Other roles see their own orders and their own or assigned requisitions. Individual order details remain available to the purchaser.

The current limit and default route apply across the organization. Departments, locations and cost centers classify a request. Real supplier routing, invoicing and production spend reporting depend on the corresponding commerce and procurement integrations.

## Approved checkout destinations

Under **Purchasing settings → Manage checkout destinations**, an organization administrator can create, edit or archive shared U.S. addresses and allow each one for shipping, billing or both. Enable the policy once the organization has an active address for each purpose. While the policy is required, checkout offers only addresses approved for the corresponding purpose. Archiving the last eligible address blocks that checkout until an administrator adds another. Personal checkouts and organizations with the destination policy turned off use the buyer’s saved personal addresses.

Sandbox confirmation rechecks membership, policy and both destination revisions while it holds the organization lock. It saves address snapshots on the order, so later changes do not alter the original order. Live checkout uses the same destination rules during review.

## Spend report and CSV

Organization administrators can group accepted sandbox merchandise amounts by department, purchaser, supplier, category, or Pacific Time month. Choose an inclusive date range. Recent orders with an approved requisition use its submitted department codes and product categories. Earlier orders appear under **Unclassified** for fields that were never recorded. Reports sum recorded quantities and unit prices and exclude cancelled and pending-approval orders. An order can contribute to more than one group. The CSV download requires the same organization-admin membership and neutralizes spreadsheet formulas in text fields.

## Verification

- `npm run check` verifies membership scope, forbidden role grants, classification scope, stale settings and prices, the limit, self-approval, reassignment, immutable versions, decision replays and organization-scoped order figures.
- After `npm run build`, `npm run test:organization-purchasing` uses disposable PostgreSQL and Chromium. It checks delegated configuration, a mobile requisition, cross-tenant denial, competing decisions, rejection of a checkout token created before policy activation, one-time use of an approved requisition, checkout confirmation replay, and the scoped spend report and CSV.
- `npm run test:account-followup` checks organization destination enforcement, separate shipping and billing choices, policy changes, archived addresses and checkout snapshots.
