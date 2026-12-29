# Aviate Supply delivery checklist

Updated: December 11, 2026.

## Product direction

A separate modern Aviate Supply eCommerce platform, using Aviate Inc/RF visual cues, Next.js, Node.js, PostgreSQL, Docker and Redis. Amazon-inspired shopping, customer account dashboards and administration will support Aviate's Grainger and Staples supply model, alongside organizational purchasing and DOE/NASA JPL punchouts.

**Identity decision:** adopt Keycloak for OAuth 2.0 / OpenID Connect (OIDC). The owner identifies OAuth 2.0 / Keycloak as a Grainger requirement; prioritize this work. The actual Grainger API authentication specification remains an onboarding dependency.

This checklist is the delivery backlog, not a claim that the capabilities are already available. Existing work is listed separately below. Future customer and administrative features remain unchecked until their acceptance conditions are met.

## Priorities and completion rules

| Priority | Meaning                                                                               |
| -------- | ------------------------------------------------------------------------------------- |
| P0       | Foundation or launch requirement; resolve before accepting real transactions.         |
| P1       | Core shopping, dashboard and operating capabilities for the first production release. |
| P2       | Later enhancements after the core buying and fulfillment workflows are reliable.      |

Mark a future item complete only after implementation and relevant automated checks. Record deployment, owner acceptance and partner certification separately. A working screen with sample data does not complete an operational workflow. Every dashboard must have permission-scoped data, loading/empty/error states and mobile/accessibility behavior.

## Existing foundation

These checkmarks mean code/configuration exists; they do not establish production or partner acceptance.

- [x] Independent application and Aviate visual styling, including gold branding and scrollbars.
- [x] Light/dark appearance preference with a persistent header control.
- [x] Supplier logos in the storefront, filters, cart, product details and procurement page.
- [x] Responsive illustrative catalog, product details, client-side search/filtering and sorting.
- [x] Browser-persisted guest cart and server-priced demonstration checkout; no real payment/order capture.
- [x] PostgreSQL schema and checksum-protected append-only migration runner.
- [x] Public catalog Redis caching code with database fallback.
- [x] Docker/Compose configuration.
- [x] Disabled-by-default cXML setup/session/cart-return sandbox and supplier adapter interface.
- [x] ESLint, Prettier, four-space editor settings, type checks and initial automated tests.
- [x] Initial public-source buyer-system research in [buyer-systems.md](buyer-systems.md).
- [x] Verify Docker, PostgreSQL migrations and Redis behavior against running services. The live catalog read from PostgreSQL during a Redis outage and repopulated the cache after recovery.
- [x] Complete a database-backed punchout sandbox round trip. A synthetic buyer received the server-priced cXML cart over local HTTPS. See [local Docker verification](verification.md#local-docker-verification--2026-12-11).

## Keycloak implementation checkpoint

The initial implementation includes OIDC sign-in with PKCE, state, nonce and signed token verification. PostgreSQL stores users, sessions and memberships. The app encrypts refresh tokens, serializes refresh, rotates sessions at sign-in, and implements logout. It also provides a protected account profile and Aviate-styled sign-in forms. The local setup command prepares the configuration, and default Compose starts Keycloak and its dedicated PostgreSQL alongside the app. Protocol tests use a signed mock issuer, and database tests use an isolated in-process PostgreSQL engine. See [keycloak.md](keycloak.md).

Local Docker services, migrations and real Keycloak sign-in, role mapping, session persistence, signed back-channel logout and app logout were verified on December 9, 2026. SMTP and registration setup, complete administrative permissions, production deployment and Grainger's partner-approved authorization remain open.

The December 11 browser check verified first sign-in and MFA enrollment for customer and platform administrator fixtures, customer denial on staff pages, administrator access to organization controls, and browser and Keycloak-initiated logout. Physical-phone enrollment and full cross-browser, accessibility, account recovery and staff lifecycle acceptance remain open. See [browser sign-in verification](verification.md#browser-sign-in-verification--2026-12-11).

## Staff and organization implementation checkpoint

A protected staff overview and paginated read-only organization directory now enforce explicit application permissions. Business-account pages recheck live database membership and restrict member identity details to organization administrators. Account navigation exposes only permitted workspaces; no self-service staff grants or commerce mutations are enabled. See [permissions.md](permissions.md) for the role matrix, verification and remaining acceptance. This advances ID-07, ID-08, ORG-10 and ADM-01; their broader acceptance remains open.

## MFA implementation checkpoint

Required password plus Microsoft Authenticator-compatible TOTP is configured for all local Aviate Supply users, including staff. The branded enrollment and OTP forms retain native Keycloak logic. Existing sessions were revoked when applying the policy. See [mfa.md](mfa.md) for local setup, verification and supervised recovery. This advances the MFA portion of ID-09; invitations, audited staff lifecycle operations, recovery acceptance and production deployment remain open.

## Organization management checkpoint

Platform administrators can now create organizations with an initial administrator, assign or remove existing-user business roles, and inspect recent audit history. Mutation permissions, issuer boundaries, transaction rollback, request replay and last-active-administrator protection are enforced on the server. See [organization-management.md](organization-management.md). This advances ADM-05, ADM-11, ORG-02 and ID-08; invitations, delegated management, purchasing policies and full acceptance remain open.

## Invitation implementation checkpoint

Platform administrators can now create private, seven-day organization invitation links, review status/activity and revoke pending links. Recipients must sign in with the intended verified identity and explicitly accept; matching membership and audit records commit atomically. Links can be copied and shared manually; email delivery and automatic identity registration remain pending. See [invitations.md](invitations.md). This advances ORG-02 and ID-09 without completing their broader acceptance requirements.

## Delegated administration checkpoint

Organization administrators can now manage buyer/approver memberships and private invitations within their own live database membership scope. Staff access and administrator-role changes remain platform-only. Removing a delegated administrator also revokes their pending delegated invitations atomically. See [delegated-administration.md](delegated-administration.md). This advances ORG-02, ORG-10, ID-08 and ID-09; department/cost-center management, email delivery, staff lifecycle operations and full acceptance remain open.

## Durable cart implementation checkpoint

Signed-in personal carts now persist in PostgreSQL with owner/mode isolation, optimistic revisions and explicit, replay-safe guest-cart merging. The storefront shows save state and retains unavailable items for review; active punchout carts stay separate. See [durable-carts.md](durable-carts.md). This advances SHOP-08 and the cart portion of SHOP-09; live catalog/pricing, browser/device acceptance, durable orders and full checkout remain open.

## Address book implementation checkpoint

Customers can save, edit and remove account-owned U.S. addresses, choose default shipping and billing addresses, retain optional delivery instructions and save order and shipment email preferences. Checkout can use saved addresses, with external postal validation still open under PAY-02. Optional email delivery is tracked separately. [Address book and preferences](address-book.md)

## Sandbox order workspace checkpoint

Platform administrators can search demo orders and see saved order lines, each supplier's status, tracking details and event history. The workspace supports simulated acknowledgments, rejections, shipments and deliveries. This advances ADM-03, OPS-01 and OPS-05. Live supplier dispatch, payment and PO states, holds, cancellations and reconciliation remain open. See the [internal order sandbox](../README.md#internal-order-sandbox).

## Catalog scale checkpoint

The storefront browses two million deterministic demo listings in pages of 24. It preserves the original sample products and uses stable IDs for generated variants across search, pagination and carts. Live mode uses indexed PostgreSQL search and cursor pagination. The [local load benchmark](verification.md#postgresql-storefront-load-test--2026-12-14) exercises live-mode browsing against two million synthetic rows. This advances SHOP-02 and LIVE-07. Approved supplier data and production load testing remain open.

## Organization pricing checkpoint

The live catalog and account cart use buyer-scoped product price overrides, with public pricing available from the storefront selector. Cart quotes revalidate the subtotal using current server prices. This advances SHOP-06, ORG-05, and PAY-05. Contract catalog restrictions, approved supplier prices, and live order acceptance remain open. [Organization pricing](organization-pricing.md)

## Checkout review checkpoint

Signed-in buyers can select saved shipping and billing addresses and review their organization, items and server-priced subtotal. Sandbox confirmation revalidates the reviewed cart and both addresses, snapshots them, and records one order per review, with the saved cart cleared atomically. This advances PAY-02, PAY-05, PAY-06 and PAY-08. Postal validation, freight, tax, payment and live order acceptance remain open. [Checkout review](checkout-review.md)

## Customer order history checkpoint

Customers can reopen sandbox orders from Your Account or Your Orders. The list supports search, order-status filters, inclusive Pacific Time date ranges and pagination. Order details show saved line prices, simulated split packages and tracking. Customers can review current prices and availability and save reorder quantities to their cart. Access follows the original purchaser account. This completes CUST-02 for the orders the application currently accepts. CUST-03 still needs live supplier tracking. [Order history verification](verification.md#customer-order-history--2026-12-15)

## 1. Identity, OAuth 2.0 and Keycloak — P0

### Aviate customer and staff identity

- [x] ID-01: Add a pinned, supported Keycloak service to local Docker development with a dedicated PostgreSQL database/user, health checks and documented startup.
- [ ] ID-02: Define separate development, test and production realms/configuration; externalize secrets and establish an HTTPS production identity hostname.
- [ ] ID-03: Register appropriate OIDC application clients and exact redirect/logout destinations; use Authorization Code with PKCE for interactive sign-in.
- [ ] ID-04: Implement sign-in, sign-out, registration policy, email verification, password recovery and account/session management using Keycloak.
- [ ] ID-05: Keep application sessions in secure HttpOnly cookies; keep service secrets and supplier tokens on the server rather than in browser storage.
- [ ] ID-06: Link identity by immutable issuer + subject to application users and organization memberships in PostgreSQL; do not use email alone as the durable identity key.
- [ ] ID-07: Define customer, organization buyer, approver, organization administrator, support, catalog, fulfillment, finance and platform administrator permissions.
- [ ] ID-08: Enforce permissions and organization ownership in every server route/query, including exports and background operations; hidden navigation is insufficient authorization.
- [ ] ID-09: Require MFA for privileged staff and implement invite, role-change, suspension, recovery and offboarding procedures with audit records.
- [ ] ID-10: Validate issuer, audience, signature, expiry and permitted claims; implement session/token renewal, logout/revocation and key-rotation handling.
- [ ] ID-11: Test unauthorized/expired tokens, cross-organization record access, privilege escalation, disabled accounts and identity-provider outages.

### Grainger API authorization

- [ ] ID-12: Obtain the approved Grainger OAuth onboarding specification: issuer/token endpoint, grant type, client authentication, audience, scopes, account mapping, test credentials and production approval process.
- [ ] ID-13: Confirm whether Grainger requires a Grainger-managed Keycloak realm, federation/trust with Aviate Keycloak, or another approved token issuer. Do not assume a token minted by Aviate Keycloak is accepted by Grainger.
- [ ] ID-14: Implement server-to-server token acquisition using the approved flow; use client credentials only if Grainger specifies it.
- [ ] ID-15: Separate human sign-in clients from integration service identities; grant each integration only its approved scopes and accounts.
- [ ] ID-16: Implement expiry-aware token reuse, bounded renewal/retry behavior, safe credential rotation and redacted authentication diagnostics; isolate any Redis token keys by supplier, client, scope and environment.
- [ ] ID-17: Pass Grainger sandbox tests for successful access, expired/invalid tokens, insufficient scope, account mismatch, throttling and revoked credentials.

**Identity acceptance:** customers and staff can authenticate; unauthorized and cross-organization requests fail; a separately authenticated Grainger sandbox request succeeds using the partner-approved issuer and scopes. An Aviate login by itself does not complete Grainger authorization.

## 2. Customer shopping experience — P1

- [ ] SHOP-01: Build real category/subcategory navigation and supplier/brand landing pages backed by approved catalog content.
- [x] SHOP-02: Replace the initial client-side catalog slice with server-side search, pagination, indexed filtering, sorting and useful no-result suggestions.
- [x] SHOP-03: Support SKU/part-number search, relevant product attributes, unit/pack information and availability filters.
- [ ] SHOP-04: Publish complete product pages with approved images, specifications, documents, variants, pack sizes and certifications where supplied and verified.
- [x] SHOP-05: Add product comparison and customer shopping/saved lists.
- [x] SHOP-06: Show the correct public or organization/contract price and purchasing eligibility; protect supplier cost and margin data.
- [ ] SHOP-07: Display supplier-backed availability, estimated lead times, shipping restrictions and price freshness without inventing stock or delivery promises.
- [x] SHOP-08: Persist authenticated carts in PostgreSQL and define guest-cart merge behavior at sign-in.
- [x] SHOP-09: Support quantity/pack validation, removal, save-for-later and clear out-of-stock/substitution handling.
- [x] SHOP-10: Provide quick ordering by SKU and an upload/review flow for bulk item lists.
- [x] SHOP-11: Support quote requests for eligible carts, with versioned pricing, expiry and conversion rules.
- [ ] SHOP-12: Finish responsive, keyboard, focus, screen-reader and light/dark acceptance for shopping and cart flows.

Category, subcategory, supplier and brand navigation, product fields and availability displays were exercised with synthetic catalog rows. SHOP-01, SHOP-04 and SHOP-07 remain open until Grainger and Staples grant access to approved content and supply availability, lead times, restrictions and pricing timestamps. Chromium verified desktop, a 320 px mobile viewport, keyboard navigation, cart status semantics and focus recovery, and light/dark persistence. SHOP-12 still requires [hands-on screen-reader acceptance](shopping.md#screen-reader-acceptance-for-shop-12).

**Shopping acceptance:** customers can find actual approved products, see their permitted prices and build a valid durable cart across devices/sessions.

## 3. Checkout and payment — P0 / P1

- [ ] PAY-01: Decide guest-checkout policy, supported payment methods, currencies and buyer account eligibility.
- [ ] PAY-02: Implement address books, shipping/billing selection, address validation and required delivery instructions.
- [ ] PAY-03: Integrate the selected payment provider using hosted/tokenized payment collection; store provider references rather than raw card data.
- [ ] PAY-04: Implement supplier-aware freight, split-shipment estimates, tax calculation and verified tax-exempt account handling.
- [ ] PAY-05: Revalidate price, availability, quantity, eligibility and freight at the server before order acceptance; explain changed totals before confirmation.
- [ ] PAY-06: Persist accepted orders, immutable line/price/address snapshots and payment references with idempotency and an explicit order state machine.
- [ ] PAY-07: Coordinate payment authorization/capture with durable order creation and supplier acceptance; recover safely from partial failures and duplicate callbacks.
- [ ] PAY-08: Show a review/confirmation page, durable order number and transactional confirmation email.
- [ ] PAY-09: Handle declined/pending payments, cancellations, partial refunds and charge/payment reconciliation.
- [ ] PAY-10: Separate card purchases, approved account/credit terms and authenticated buyer POs; prevent fulfillment from a punchout cart return alone.

**Checkout acceptance:** an authorized purchase creates exactly one durable order and a reconcilable payment/PO record, including failure/retry cases.

## 4. Customer dashboard: Your Account — P1

- [ ] CUST-01: Account overview with recent orders, open shipments, quotes, returns and notifications.
- [x] CUST-02: Your Orders with search, date/status filters, line detail and reorder actions using current prices/availability.
- [ ] CUST-03: Shipment tracking with split packages, supplier tracking references and delivery status.
- [ ] CUST-04: Downloadable invoices, receipts, credit notes and order/quote documents, protected by record ownership.
- [x] CUST-05: Shipping/billing addresses and contact preferences.
- [ ] CUST-06: Provider-managed saved payment methods, where supported, with no raw card storage.
- [ ] CUST-07: Saved shopping lists, frequently ordered items and shared lists where the account permits.
- [ ] CUST-08: Quote requests, versioned quote review, acceptance/expiry and eligible conversion to order.
- [ ] CUST-09: Return/refund requests, cancellation eligibility and progress tracking.
- [ ] CUST-10: Support requests linked to orders and account notifications with delivery/preferences controls.
- [x] CUST-11: Security/account settings linked to Keycloak, including active sessions and available MFA controls. [Browser verification](verification.md#browser-sign-in-verification--2026-12-11)

Your Account shows recent sandbox orders, open shipments and active quotes. CUST-01 still needs returns and notifications. Customers can download their sandbox receipts, and CUST-04 still needs live invoices, credit notes and other order and quote documents. CUST-07 still needs frequently ordered items and permission-scoped shared lists. CUST-08 still needs quote acceptance and conversion tied to the resulting order. [Checkout and receipts](checkout-review.md) · [Shopping and quotes](shopping.md)

**Customer dashboard acceptance:** each customer sees only permitted account records and can complete each displayed action; links and dashboard metrics use real data.

## 5. Organization purchasing dashboard — P1

- [x] ORG-01: Organization overview with open requisitions, approvals, orders, spend and exceptions.
- [x] ORG-02: Invite/remove members, assign permitted purchasing roles and maintain departments, locations and cost centers.
- [x] ORG-03: Configure purchasing limits and approval routing; enforce designated approvers and prevent prohibited self-approval.
- [x] ORG-04: Requisition review with immutable submitted versions and an audit trail of approvals/rejections.
- [ ] ORG-05: Organization/contract-specific catalogs, pricing, approved products and purchasing restrictions.
- [ ] ORG-06: Shared lists, bulk/repeat ordering, quote requests and approved billing/shipping destinations.
- [ ] ORG-07: PO number validation, account terms and invoice/document access for permitted roles.
- [x] ORG-08: Spend reports and authorized exports by department, user, supplier, category and period.
- [ ] ORG-09: Punchout session/cart-return visibility and actionable procurement exceptions.
- [x] ORG-10: Verify organization administrators cannot grant platform-wide privileges or access another organization's data.

The purchasing workspace covers internal requisitions and recorded sandbox orders. Each organization can set a merchandise subtotal limit and a default approver. A configured policy requires an unused approval for the exact cart at checkout, and a confirmed sandbox order records which requisition it used. Overview order figures and spend exports use sandbox merchandise amounts. [Purchasing behavior and verification](organization-purchasing.md)

ORG-05 still needs approved-product allowlists and broader catalog restrictions. ORG-06 now enforces approved shipping and billing destinations when configured and still needs shared lists. ORG-07 still needs PO validation, account terms and access to invoices and documents. ORG-09 still needs an organization-scoped view of punchout activity and exception handling.

**Organization acceptance:** a buyer can submit a requisition, an authorized approver can decide it, and financial/catalog data stays isolated by organization.

## 6. Aviate administration and dashboards — P1

| Workspace                   | Dashboard and operational capabilities                                                                                                    |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Executive overview          | Revenue/orders, gross margin where permitted, fulfillment performance, customer activity and exceptions with defined metric calculations. |
| Orders and fulfillment      | Searchable orders, statuses, payment/PO validation, supplier routing, shipments, holds, cancellations and returns.                        |
| Catalog and merchandising   | Products, taxonomy, media/specifications, attributes, merchandising, visibility and data-quality exceptions.                              |
| Customers and organizations | Account/member administration, approval of business accounts, catalogs, pricing/terms access and suspension.                              |
| Pricing and quotes          | Supplier cost visibility by role, margins, contract pricing, quote versions, approval and expiry.                                         |
| Supplier operations         | Grainger/Staples authentication health, ingestion runs, rejects, retries, account mappings and document acknowledgments.                  |
| Finance                     | Captures/refunds, supplier/customer invoices, credit notes, tax/freight reconciliation and exports.                                       |
| Support                     | Customer/order lookup, cases, communication history and documented resolution actions.                                                    |
| Platform operations         | Role/audit events, job failures, cache/database health and configuration change history.                                                  |

- [ ] ADM-01: Create a protected admin shell with role-specific navigation and server-enforced action permissions.
- [ ] ADM-02: Deliver the executive overview with date filters, documented metric definitions and drill-through to underlying records.
- [ ] ADM-03: Build order search/detail with an audited exception/hold workflow and eligible fulfillment/cancellation actions.
- [ ] ADM-04: Build product/category/media administration with draft/publish, import preview, validation and supplier provenance.
- [ ] ADM-05: Implement customer/organization account review, member management and approved terms/catalog access.
- [ ] ADM-06: Manage price/margin rules and customer contracts with effective dates, approvals and retained order/quote snapshots.
- [ ] ADM-07: Build quote authoring, issue/revise/expire workflows and authorized customer acknowledgment.
- [ ] ADM-08: Manage shipping, payment, tax and return policies without exposing secrets in admin pages or exports.
- [ ] ADM-09: Add supplier sync/document queues with retry/reconciliation controls; protect against duplicate fulfillment from manual retries.
- [ ] ADM-10: Build finance and support workspaces with scoped access to sensitive data and logged privileged actions.
- [ ] ADM-11: Provide searchable audit history for price, role, order, refund, integration and configuration changes.
- [x] ADM-12: Add authorized CSV/report exports with organization filtering and spreadsheet-formula injection protection. The Top Products and Order Ledger CSVs follow the Finance dashboard’s individual organization filter and record it in the export audit.
- [ ] ADM-13: Add bulk-action previews, explicit confirmation for irreversible actions and useful per-record failure results.
- [ ] ADM-14: Validate all dashboard totals against source records and label freshness, unavailable data and empty states accurately.

**Admin acceptance:** staff can operate real orders, catalog, accounts and exceptions within their roles; every financial/privileged change is auditable.

The Finance workspace implements scope-checked sandbox eCommerce metrics, an order ledger with subtotal and supplier exceptions, and audited CSV exports. The exports complete ADM-12 for the current Finance reports. Support tooling, payment and invoice records, production reports and settlement reconciliation remain open under ADM-10 and ADM-14. [Finance reporting](finance.md)

## 7. Supplier catalog and fulfillment integrations — P0 / P1

### Grainger APIs

- [ ] GR-01: Complete ID-12 through ID-17 and obtain approved API/account access.
- [ ] GR-02: Confirm catalog/image/content rights, supported endpoints, schemas, pricing context, pagination, quotas and change/delete semantics.
- [ ] GR-03: Implement staged catalog ingestion with supplier SKU mapping, attribute/UOM/UNSPSC validation and approved product activation.
- [ ] GR-04: Implement account-scoped pricing and availability updates with freshness, retry, throttling and reconciliation rules.
- [ ] GR-05: Keep public and contract price caches separate by organization/account, currency, scope and version; invalidate safely after updates.
- [ ] GR-06: Confirm the approved ordering channel and implement accepted-order routing, acknowledgments, backorders, shipments and invoices for the agreed scope.
- [ ] GR-07: Build a supplier operations dashboard for authentication status, sync runs, rejected records, stale data, quotas and failed order/document work.
- [ ] GR-08: Validate order totals, duplicate submission protection, returns/cancellations and end-to-end sandbox acceptance with Grainger.

### Staples cXML file integration

- [ ] ST-01: Obtain the partner-approved onboarding specification and sample documents; confirm catalog content format separately from cXML transaction documents.
- [ ] ST-02: Configure the agreed file-transfer channel and secret references without committing credentials or asking for already-provided secrets again.
- [ ] ST-03: Confirm Staples account mappings, document types, identifiers, units, classifications, pricing, taxes and freight rules.
- [ ] ST-04: Implement validated, staged catalog ingestion with product updates/deletions, duplicate-file detection and reconciliation.
    - [x] Stage the Staples exhibit in private PostgreSQL tables, preserve supplier actions and exact source amounts, flag duplicate SKUs, and verify identical-file replay. Catalog publication and applying approved updates or deletions remain open. [Staples catalog ingestion](staples-catalog-ingestion.md)
    - [x] Add a catalog staff preview of staged Staples product images and partner costs, searchable by SKU or product name. [Staples catalog preview](staples-catalog-ingestion.md#preview-product-images)
- [ ] ST-05: Implement agreed PO/order acknowledgments, invoice and shipment/ASN workflows with durable document receipt and deduplication.
- [ ] ST-06: Build file/document queues, quarantine/rejection reasons, retry controls and alerting with payload/credential redaction.
    - [x] ST-06 / ADM-09 visibility. Platform administrators can review saved Staples test PO attempts, confirmation estimates and split ASNs, and filter unresolved sends and shipment discrepancies. [Staples reconciliation](staples-cxml-test.md#reconciliation-workspace)
- [ ] ST-07: Validate purchasing, partial fulfillment, cancellations/returns, invoices and reconciliation in Staples end-to-end testing.

ST-05 has an offline PO, order confirmation and ASN round trip. A sandbox order's Staples lines can be sent through a mock transport. Confirmations record accepted quantities and estimates, and authenticated test ship notices update split-package quantities in Your Orders. At the December 18, 2026 check-in, Aviate confirmed receipt of the test connection details and the PO and ASN samples. Penny supplied the cXML order confirmation sample in her follow-up. [Staples offline integration](staples-cxml-test.md)

#### Staples onboarding TODOs

**First test PO**

- [ ] **ST-02a (Aviate engineering)** Verify the received Staples test connection details, configure the test PO sender using secret references, and check that it uses the test environment. Confirm the return channel, destination and credential profile for cXML confirmations and ASNs with Penny.
- [ ] **ST-03a (Penny and Chris, Staples)** Provide one approved Staples SKU with its unit, pack, classification and test pricing details for the first PO. Track the full approved catalog and feed format separately under ST-01 and ST-04.
- [ ] **ST-05a (Aviate engineering)** Prepare one Washington test PO with that SKU, a stable Aviate PO number, a ship-to address supplied in the PO, and reviewed billing and totals. Validate the XML and record the PO number and payload ID for reconciliation.
- [ ] **ST-07a (Dayne, Aviate)** Submit the authorized test PO to the verified Staples test endpoint and record the result. Penny's recap lists January 1, 2027 as the submission target.
- [ ] **ST-07b (Penny, Staples)** Build and validate Staples' inbound PO mapping from the test PO. Confirm the ship-to is read from the PO and outbound transactions reference Aviate's PO number. Review progress at the planned first-week-of-January check-in.

**Confirmation, shipment and invoice**

- [x] **ST-05b (Aviate engineering)** Build and test the cXML `ConfirmationRequest` receiver offline. Authenticate the sender, match Aviate's PO and original payload and line references, and deduplicate by confirmation and payload IDs. Record confirmed quantities and supplier estimates separately from technical PO receipt and actual shipment quantities.
- [ ] **ST-05c (Aviate operations)** Choose a designated confirmation mailbox or a per-PO email address and confirm the choice with Penny. Include the confirmed email field in the PO if per-PO delivery is selected.
- [ ] **ST-07c (Aviate and Staples)** After Staples validates the PO mapping, test and reconcile both email and cXML confirmations against the original PO. Test cXML ASNs against the same PO, including split packages, tracking and duplicate notices.
- [ ] **ST-05d (Aviate finance and Staples)** Agree on PDF invoice delivery, required references and access. Verify a test invoice can be matched to the PO and reviewed by authorized staff.
- [ ] **ST-03b (Aviate finance)** Confirm the Washington tax-exemption treatment for the pilot with Staples. Check which exemption documents Staples needs before expanding into additional states.

**Supplier acceptance:** approved content/prices reach the catalog, an accepted customer order/PO is transmitted once through the agreed channel, and acknowledgment/shipment/invoice records reconcile.

## 8. DOE / NASA JPL punchouts and POs — P0 / P1

- [ ] PO-01: Confirm the exact DOE-related legal buyer/site and JPL contracting entity, procurement platform, service destination and supplier enrollment path.
- [ ] PO-02: Obtain the buyer-specific cXML/other protocol onboarding package; use PNNL PeopleSoft/cXML research only where that is the actual intended account.
- [ ] PO-03: Maintain per-buyer/per-environment identities, approved return URLs, contracts, catalog scopes, prices, units and required extrinsics.
- [ ] PO-04: Define how authenticated punchout sessions map to an organization and shopper permissions without requiring an unintended interactive login or treating a supplied email as identity proof.
- [ ] PO-05: Certify setup authentication, one-time launch, session expiry/replay protection and secure cart-return behavior with each buyer.
- [ ] PO-06: Implement partner-required create/edit/inspect operations, shipping/billing fields, classifications and cart totals.
- [ ] PO-07: Make buyer requisition approval distinct from final PO receipt and acceptance.
- [ ] PO-08: Implement authenticated, validated PO receipt with idempotency, duplicate/amended PO handling, account/contract checks and clear acknowledgment semantics.
- [ ] PO-09: Persist immutable PO/order snapshots and approved price/version details before fulfillment routing.
- [ ] PO-10: Implement required confirmations, shipment notices, invoices, credit notes and buyer-side reconciliation.
- [ ] PO-11: Add adapters for additional confirmed purchasing systems rather than assuming all DOE/JPL accounts share one protocol.
- [ ] PO-12: Pass buyer certification and document sandbox-to-production credential/endpoint changes and support ownership.

**Procurement acceptance:** each intended buyer can shop, return a requisition, approve it in its system and send an independently authenticated PO that Aviate can accept and fulfill without duplicate orders.

## 9. Fulfillment, returns and reconciliation — P1

- [x] OPS-01: Define the order/payment/PO/fulfillment state machines and permitted transitions, including uncertain PO responses, supplier rejections and split shipments. [Order lifecycle](order-lifecycle.md)
- [ ] OPS-02: Route eligible order lines to Grainger or Staples while retaining one customer-facing order and supplier-specific fulfillment records.
- [ ] OPS-03: Implement a durable PostgreSQL-backed job/outbox boundary with retries, deduplication, dead-letter handling and reconciliation; Redis cache eviction must not lose orders.
    - [x] Persist and process the Staples sandbox dispatch outbox, with bounded pre-dispatch retries, recovery of expired leases, and reconciliation of uncertain sends. [Staples test dispatch outbox](staples-cxml-test.md#test-dispatch-outbox)
- [ ] OPS-04: Handle supplier rejections, changed availability, backorders, partial shipments and approved substitutions with customer communication.
- [ ] OPS-05: Track supplier references, shipment lines, tracking numbers and expected delivery updates.
- [ ] OPS-06: Coordinate cancellations and refunds with actual supplier/payment state and prevent double credits.
- [ ] OPS-07: Implement return eligibility, RMA requests, supplier return instructions, receipt and refund/credit completion.
- [ ] OPS-08: Reconcile customer charges, supplier costs, freight, taxes, invoices and credits, exposing exceptions to finance.
- [ ] OPS-09: Send reliable order/shipment/return emails with templates, delivery retries and a communication history.

## 10. Amazon-inspired enhancements — P2

- [ ] PLUS-01: Recently viewed products, relevant cross-sells and recommendations with preference/privacy controls and no invented ratings or stock claims.
- [ ] PLUS-02: Customer reviews and Q&A with moderation, abuse handling and a documented verified-purchase policy.
- [ ] PLUS-03: Promotions, coupons and eligible volume discounts with margin controls and transparent pricing.
- [ ] PLUS-04: Scheduled reorder reminders; separately scope opt-in subscriptions, recurring payments and cancellation controls before automated purchasing.
- [ ] PLUS-05: Deeper analytics: search conversion, repeat ordering, supplier performance and customer cohorts with documented metric definitions.
- [ ] PLUS-06: Customer notification center and optional back-in-stock/price alerts with consent and throttling.
- [ ] PLUS-07: Decide whether a third-party seller marketplace is a future business requirement; define seller onboarding, payouts and disputes before adding seller-console scope.

## 11. Deployment and production acceptance — P0

- [ ] LIVE-01: Choose hosting/ownership for Next.js, PostgreSQL, Redis, Keycloak, secrets and integration workers, including test and production environments.
- [ ] LIVE-02: Verify Docker startup, database migrations, integration job recovery, cache outage behavior and Keycloak restart/recovery. Startup, migration replay, Redis fallback and Keycloak recovery have been verified locally. Integration job recovery depends on OPS-03. See [verification notes](verification.md).
- [ ] LIVE-03: Configure HTTPS, production origins/callbacks, trusted proxies, cookie settings and security headers.
- [x] LIVE-04: Add CI for lint, four-space formatting checks, types, tests and production builds. Protect applied SQL migration history. The workflow also checks the bundled standalone server and runs browser and HTTP checks against a disposable full Compose stack.
- [ ] LIVE-05: Monitor authentication failures, ingestion freshness, document/job failures, payment/PO exceptions, app errors and reconciliation gaps. Platform administrators can now inspect dependency status, and CI checks aggregate readiness. Event monitoring and alerts remain open.
- [ ] LIVE-06: Test backup and restore for commerce data and Keycloak configuration and state. CI rehearses restoring both databases and checks the commerce migration ledger, a synthetic commerce record, and Keycloak realm configuration. Production backup retention, recovery objectives, restored-service testing and incident ownership remain open.
- [ ] LIVE-07: Local benchmarks passed all 280 catalog requests against two million products, 80 mock-buyer punchout round trips, 480 dashboard requests, and 72 organization price-isolation cases at eight-way concurrency. Agree on production catalog size, concurrent user load and response-time targets, then benchmark search, price isolation, checkout, dashboards and punchout under that load.
- [ ] LIVE-08: Complete authorization, tenant isolation, admin/MFA, token handling, rate limiting, audit and secret-redaction reviews.
- [ ] LIVE-09: Establish retention/access/deletion policies for customer, identity, payment references, buyer documents and audit records.
- [ ] LIVE-10: Complete owner acceptance for mobile/desktop, keyboard/screen-reader workflows, light/dark appearance and all dashboard states.
- [ ] LIVE-11: Obtain Grainger, Staples and each intended buyer's relevant integration acceptance; record evidence separately from local automated tests.
- [ ] LIVE-12: Run and reconcile an authorized end-to-end purchase: customer payment or buyer PO → supplier acceptance → shipment → invoice/credit handling before enabling broad purchasing.
- [ ] LIVE-13: Review code and tests against the repository’s engineering standards. Audit correctness, access boundaries, accessibility, dependency hygiene, recovery paths and migration safety. Review test coverage for core workflows and known failures, remove flaky or redundant tests, and close priority gaps. Record evidence from lint, formatting, type checks, unit and integration tests, builds and browser smoke tests. Track remaining findings by severity and owner.
    - [x] Add checkout, shopping, organization purchasing, customer account, and finance browser regressions to the CI verification job. [Code and test quality verification](verification.md#code-and-test-quality-verification)
    - [x] Cover Staples persistence failures before and after transport and during confirmation and shipment writes. Verify safe retry, complete rollback, and visibility of unresolved attempts. [Staples recovery verification](verification.md#staples-recovery-verification)
    - [x] Verify migration rollback, concurrent recovery, replay, and checksum protection against PostgreSQL 17 in CI. [Migration recovery verification](verification.md#migration-recovery-verification)

## Recommended delivery order

| Stage                                  | Concrete outcome                                                                                         | Depends on                                                        |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| 1. Identity and organization model     | Keycloak login, protected routes/admin shell, organization isolation, Grainger OAuth onboarding details. | Identity hosting/configuration and supplier onboarding documents. |
| 2. Real catalog and durable commerce   | Grainger/Staples ingestion, scoped prices, persistent carts, order snapshots and fulfillment queue.      | Approved supplier access, schemas and catalog rights.             |
| 3. Customer and business accounts      | Your Account, order history, lists, quotes, members and approvals using real records.                    | Stages 1–2 and agreed role/purchasing policies.                   |
| 4. Staff operating dashboards          | Catalog, order, supplier, support, finance and reporting workspaces.                                     | Stage 1 authorization plus the underlying durable workflows.      |
| 5. Checkout and procurement acceptance | Payment/tax/shipping workflows, buyer-specific punchout/PO flows and partner certification.              | Approved providers, supplier ordering and buyer onboarding.       |
| 6. Production release                  | Verified operations, performance, recovery, owner/partner acceptance and controlled enablement.          | Required P0/P1 acceptance above.                                  |
| 7. Enhancements                        | Recommendations, reviews, promotions, alerts and other approved P2 items.                                | Stable transactional data and the core release.                   |

Buyer and supplier discovery/certification preparation can proceed while account/dashboard implementation is underway. No stage implies permission to issue real purchases without the relevant business authorization.

## Decisions and external dependencies

- Grainger OAuth specification and whether Keycloak is Aviate-managed, Grainger-managed or federated for the relevant interface.
- Grainger and Staples approved catalogs, account pricing, transfer/API schemas and fulfillment document/channel scope.
- Actual DOE/JPL buyer accounts and purchasing systems; their onboarding packages, contracts and approval/certification criteria.
- Payment, tax, freight, returns, account-credit policies and transactional email provider.
- Production hosting and operational ownership; required catalog scale and performance targets.
- Whether future seller marketplace or subscription capabilities belong in the product scope.

## Authentication references and evidence limits

- [Keycloak OIDC application integration](https://www.keycloak.org/securing-apps/oidc-layers): interactive authorization-code and service-account/client-credentials flows have different purposes.
- [Keycloak Server Administration Guide](https://www.keycloak.org/docs/latest/server_admin/index.html): realm/client, service-account and credential administration.
- [OAuth 2.0 Security Best Current Practice, RFC 9700](https://www.rfc-editor.org/rfc/rfc9700.html): secure OAuth deployment considerations, including PKCE and redirect protection.

The owner's Grainger requirement is recorded above. Public material reviewed did not establish the exact Grainger API grant, issuer, audience, scopes or requirement to trust an Aviate-managed Keycloak realm. Confirm those against the actual partner onboarding specification before implementation choices are treated as certified.
