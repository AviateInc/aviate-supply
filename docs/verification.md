# Initial verification — 2026-12-08

## Passed

- Next.js 16.5.1 production build, including framework TypeScript validation.
- Standalone TypeScript check (`npm run typecheck`).
- Eight pricing/cXML unit tests (`npm test`): server-owned integer-cent prices, invalid quantities/duplicates, setup fields, XML declaration/size handling, HTTPS allowlists, constant-time secret comparison, escaped buyer-specific cart XML, well-formed setup response.
- Fifteen HTTP checks against the built standalone app: storefront and procurement responses, content, demo health, absent buyer session, stylesheet reference and delivery, logo asset, demo totals, invalid quantity rejection, origin rejection, unauthenticated cart return, disabled setup, and unimplemented PO rejection.

The HTTP harness is `scripts/smoke.mjs`. Run a built server with `APP_ORIGIN=http://127.0.0.1:3100`, `PORT=3100` and `HOSTNAME=127.0.0.1`, then run `node scripts/smoke.mjs`. Override `SMOKE_ORIGIN` for another configured origin. The exact origin is required for same-origin checkout validation.

## Environment and limits

Source was staged to a temporary local directory for dependency installation and validation because extraction on the selected UNC network share was very slow. The formatted source, package lockfile and documentation were copied back to the selected workspace and compared for identity. The interrupted network-share `node_modules` directory is generated state and should be replaced with `npm ci` before running from that share. A local checkout is recommended for day-to-day development.

Browser automation could not start because its runtime failed to initialize with the network-share working directory. There is no claimed visual, mobile, keyboard or screen-reader acceptance from this session. HTTP checks confirm server responses and delivered assets, not browser interaction.

Docker was not installed, so Docker image/Compose execution, PostgreSQL migrations against a real server, Redis integration/fallback behavior, and cXML database-backed session round trips were not tested here. These are explicit remaining checks. Supplier integrations and buyer certification have not been performed. No live orders or payments were submitted.

## Local Docker verification — 2026-12-11

- The default Compose stack passed all 18 HTTP smoke checks. In an isolated Docker network, the migration image applied all 10 migrations to fresh PostgreSQL.
- The production web image populated Redis from PostgreSQL with a 60-second TTL and served a warm cache hit. After stopping Redis, the same web container served the updated PostgreSQL catalog. Restarting Redis repopulated the cache without restarting the web app.
- The production web image completed a cXML round trip over loopback HTTPS. PostgreSQL stored the launch token hash, rejected duplicate setup payloads and enforced one-time launch and session expiry. The HTTPS test client used the scoped session cookie and submitted the `cXML-urlencoded` field to a mock buyer. The buyer received the expected cookie and the server-priced USD 24.90 cart. No order was recorded.
- Negative checks covered an incorrect shared secret, an unapproved return URL, a foreign request origin and cart return without a session. The test client simulated the form submission. Browser acceptance and buyer certification remain open.

The isolated services used synthetic fixtures and were removed after verification. The default local stack, its databases and its environment files stayed in place.

## Browser sign-in verification — 2026-12-11

With the local Compose stack running after `npm run auth:setup`, install the browser once and run the check from the repository directory.

```powershell
npx playwright install chromium --only-shell
npm run test:auth-browser
```

- Headless Chrome exercised the running Compose stack with two disposable Keycloak users, a customer at a 390-pixel mobile viewport and a platform administrator at a 1440-pixel desktop viewport.
- Both users reached the branded Microsoft Authenticator enrollment form. Entering a password alone left them signed out. The customer's invalid enrollment code was rejected, and both users reached their account after entering a valid code generated from their fixture seed.
- The customer had no staff workspace link and saw access-denied pages on `/admin` and `/admin/organizations`. The platform administrator followed the staff workspace and organization links and saw the organization creation form.
- Both users signed out through the browser. The app cleared each session cookie and redirected the user to sign-in when they reopened a protected page.
- The administrator signed in again with a fresh TOTP code. Keycloak-initiated logout revoked the active app session and sent the browser back to sign-in on the next staff workspace visit.

The browser runner generated the MFA codes for the fixtures and removed the temporary accounts from Keycloak and the app database. Physical-phone QR enrollment and the full cross-browser and accessibility review remain open.

A follow-up used the **Manage security settings** link from Your Account in the running Compose stack. After signing in to the Keycloak account console with a disposable account and a fresh TOTP code, Chromium verified that **Device activity** showed the current session and **Signing in** showed the enrolled authenticator.

## CI and migration history verification — 2026-12-11

- The local CI commands passed lint, formatting, type checking, all 50 tests, the production build, and the standalone authentication checks.
- The migration guard accepted a new numbered migration in a disposable Git repository. It rejected an existing migration rewrite or rename, a backfilled number, duplicate numbering, an unversioned SQL file, and an invalid baseline argument.
- The GitHub Actions workflow is configured for pull requests and pushes to `main`. The new full-stack job's first hosted run is pending.

### Full-stack CI and restore rehearsal

The full-stack job starts the same Compose configuration used for local development. It checks `/api/health` for a connected commerce database, runs `scripts/smoke.mjs`, and runs `npm run test:auth-browser` against real Keycloak with disposable users. The job removes the dedicated Compose project and its volumes even when a check fails.

`node scripts/check-db-restore.mjs` runs inside that test workflow. It uses `pg_dump` and `pg_restore` to restore each database to a freshly created database in its PostgreSQL container. It compares the commerce fixture and migration checksums and verifies Keycloak's realm, OIDC client, MFA flow and login theme. The archives and restore databases are temporary. Production backup storage, recovery targets, and service cutover still need an operational plan.

## Keycloak restart verification — 2026-12-11

- An isolated Compose project applied all 10 commerce migrations. A second migration run applied zero changes.
- While Keycloak was stopped, commerce health still reported a connected database. An existing Aviate session stayed valid within its token lifetime, and a separate anonymous browser remained signed out.
- After Keycloak restarted, discovery returned the same issuer and the test identity retained its MFA enrollment. A fresh browser signed in with the fixture's password and a new TOTP code while the original web container stayed running.
- The recovery project and its disposable volumes were removed. Integration worker recovery remains open until the durable worker and retry workflow exist.

## Platform readiness verification — 2026-12-11

- A standalone build reported `ready` with PostgreSQL, Redis, and Keycloak connected. The public `/api/ready` response contained only the aggregate status and used `Cache-Control: no-store`.
- Test instances pointed at an unresponsive Redis socket returned HTTP 200 with `degraded`. An unresponsive Keycloak endpoint returned HTTP 503 with `unavailable`. Commerce database health stayed connected in both cases.
- A browser run confirmed that platform administrators could see the dependency results and customers were denied access to that page. The full-stack CI job now requires a `ready` result before running the storefront smoke tests.

## Catalog scale verification — 2026-12-11

- The local Docker storefront displayed 2,000,000 generated listings in pages of 24, with eight cards on page 83,334. The demo used the original artwork and left the PostgreSQL product table empty.
- Chromium at a mobile viewport verified next-page navigation, a direct jump to the last page, exact SKU search, supplier filtering, price sorting, and cart persistence after returning to the first page and reloading. The HTTP checks verified that checkout prices a generated item by ID.
- The catalog migration applied to local PostgreSQL. The live-catalog integration test paged through 259 active records with indexed search and stable sort boundaries.

## PostgreSQL storefront load test — 2026-12-14

With Docker running, build the standalone storefront and run the benchmark from the repository root.

```sh
npm run build
npm run test:catalog-load
```

The benchmark starts a disposable PostgreSQL 17 container with a six-CPU limit and a 1,152 MiB memory limit. It inserts two million synthetic listings based on the existing demo products, applies the catalog indexes, and verifies the row count. A standalone Next.js storefront serves live-mode requests on loopback with Redis disabled. The benchmark removes its temporary app process and database container when it finishes.

The first run exposed PostgreSQL statement timeouts on exact SKU and popular price-sorted searches. For a selective keyword search, p95 was 4,310 ms. PostgreSQL was walking the display-order index to look for matches. The catalog now finds matching IDs and sort values through separate full-text and SKU-prefix scans before sorting and loading the product cards. Migration `012` rewrites the products table to populate the stored search document, which PostgreSQL uses when it needs to recheck full-text matches. Unfiltered browsing uses the keyset indexes.

In the 768 MiB trials, the broad price-sorted search passed its warm-up but hit the five-second PostgreSQL statement timeout on all 40 requests at eight-way concurrency, with both two- and six-CPU limits. Exact SKU search had a p95 of 24 ms with two CPUs. Following those trials, the query was changed to sort candidate keys directly, avoiding the materialized intermediate result, and the memory limit was raised to 1,152 MiB.

The final run used eight concurrent requests and 40 measured requests per scenario after a warm-up. The product table and its indexes occupied 1,611 MiB. Latency covers the full HTML response. Percentiles cover successful requests.

| Storefront scenario            | Successful | p50      | p95      |
| ------------------------------ | ---------- | -------- | -------- |
| First page                     | 40/40      | 40 ms    | 73 ms    |
| Exact SKU                      | 40/40      | 23 ms    | 26 ms    |
| Selective keyword search       | 40/40      | 33 ms    | 35 ms    |
| No results                     | 40/40      | 18 ms    | 21 ms    |
| Popular search sorted by price | 8/40       | 2,680 ms | 2,682 ms |
| Deep cursor page               | 40/40      | 37 ms    | 51 ms    |

The popular price-sorted search hit the five-second database timeout on 32 requests in that run. The benchmark exits with a failure when any measured request fails.

### Price-ordered search follow-up

On the same fixture, `EXPLAIN (ANALYZE, BUFFERS)` showed the former query retrieving 250,000 matches and reading 117,803 table and index pages to return the first page. That plan took 3,830 ms. With a price-ordered GiST index, the full-text branch read 656 pages and returned the first 25 rows in 97 ms in an isolated query.

Migration `013` installs PostgreSQL's `btree_gist` extension and builds the index on active products. Apply it before starting the updated web image. The migration builds the index in a regular transaction, which blocks writes to the products table during the build. The storefront still uses full-text and SKU-prefix matches with the same price and product-ID ordering.

With the same two-million-row fixture, database limits, and eight-way concurrency, all 280 requests passed across seven scenarios. The price-sorted scenarios each verified the first SKU and the 24 rendered product cards. The product table and indexes occupied 1,823 MiB, up from 1,611 MiB. Redis remained disabled.

| Price sort | Successful | p50   | p95   |
| ---------- | ---------- | ----- | ----- |
| Ascending  | 40/40      | 33 ms | 41 ms |
| Descending | 40/40      | 30 ms | 32 ms |

The first-page, deep cursor, exact SKU, selective keyword, and no-results scenarios each passed all 40 requests. Production workload targets and load testing of the other commerce journeys remain open under LIVE-07.

## Punchout sandbox load test — 2026-12-14

`npm run test:punchout-load` passed 80 of 80 HTTPS round trips at eight-way concurrency. End-to-end latency was 34 ms at p50, 76 ms at p95, and 82 ms at maximum. Each round trip covers cXML setup, one-time launch, session lookup, server pricing, and a form post to the mock buyer. The run used a local TLS client and a PostgreSQL-backed standalone storefront in demo mode.

Both mock buyers reused the same payload IDs. The benchmark verified distinct cart namespaces, buyer cookies and return URLs, and checked the returned SKU, quantity, unit price and total against each fixture. Replaying a setup for the same buyer or reusing its launch URL failed. Cart returns without a session or from an unapproved origin also failed, and checkout rejected active punchout sessions. PostgreSQL recorded 82 launched sessions including the two warm-ups and zero orders.

This verifies the sandbox protocol under local load. Partner certification, buyer-specific pricing and production acceptance remain open. [Benchmark setup](punchout-sandbox.md#run-the-local-load-test)

## Platform-status dashboard load test — 2026-12-14

With Docker running, run `npm run build` and then `npm run test:dashboard-load`. The benchmark starts a standalone app, PostgreSQL, Redis and a loopback OIDC discovery fixture. It creates eight administrator and eight customer sessions through the application session store.

The benchmark checks that administrators see dependency details, customers and anonymous visitors do not, and `/api/ready` exposes only the aggregate state. It pauses the disposable Redis container and then simulates an OIDC discovery outage. It checks degraded and unavailable responses and verifies recovery in the same application process.

The administrator view displays the check time in Pacific Time (PT), and the benchmark compares the displayed value with the underlying timestamp converted to `America/Los_Angeles`.

All 240 measured requests passed at eight-way concurrency. Each scenario measures responses after the dashboard and public readiness endpoint report the expected state.

| Scenario                        | Passed | p50   | p95   |
| ------------------------------- | ------ | ----- | ----- |
| Administrator, ready            | 80/80  | 26 ms | 64 ms |
| Customer, access denied         | 80/80  | 18 ms | 23 ms |
| Administrator, Redis outage     | 40/40  | 21 ms | 28 ms |
| Administrator, discovery outage | 40/40  | 24 ms | 26 ms |

Public readiness reported `ready` and `degraded` with HTTP 200, and `unavailable` with HTTP 503. The administrator dashboard remained available during both outages. After recovery, both endpoints reported `ready` without restarting the app.

### Sandbox order workspace

`npm run test:dashboard-load` also seeds 20,000 synthetic sandbox orders and one legacy order in its disposable database. It exercises the first page, page 100, supplier search, mixed-case snapshot search and fulfillment history. The access checks cover customer and fulfillment staff attempts to open the list and detail routes, including a customer who owns the synthetic order. An administrator also attempts to open the legacy order. The measured routes read stored snapshots and simulated fulfillment events.

All 240 sandbox-order requests passed at eight-way concurrency. The order detail displayed line snapshots, tracking information and rejection history. Shipping addresses stayed out of the rendered workspace.

| Scenario                       | Passed | p50    | p95    |
| ------------------------------ | ------ | ------ | ------ |
| First page                     | 40/40  | 41 ms  | 82 ms  |
| Snapshot search                | 40/40  | 191 ms | 264 ms |
| Supplier search                | 40/40  | 192 ms | 207 ms |
| Page 100                       | 40/40  | 36 ms  | 38 ms  |
| Detail and fulfillment history | 40/40  | 28 ms  | 34 ms  |
| Customer access denied         | 40/40  | 18 ms  | 26 ms  |

## Organization price isolation — 2026-12-14

`npm run test:organization-pricing` starts a live-mode storefront with disposable PostgreSQL and Redis. Two synthetic organizations set different prices for the same SKU. The benchmark covers a buyer from each organization, a buyer who belongs to both, explicit public pricing, guests, and requests that name an organization without a buyer membership.

All 72 cases passed at eight-way concurrency with a p95 of 115 ms. Each case checked catalog HTML and product lookup, and the single-organization buyer cases also checked the saved cart. The warmed Redis entry retained the public page. Separate checks verified effective-price sorting and cursor pagination, public prices for products without overrides, quote revalidation after a price update, and loss of private access after membership removal. A Chromium check switched between organizations, repriced a saved cart and verified the live quote. The two-million-product public catalog benchmark passed its 280 requests.

## Checkout review and confirmation — 2026-12-14

`npm run test:checkout` verified address ownership, changed address and cart revisions, buyer membership removal, unavailable items, and changed line prices even when the subtotal stayed the same. Six concurrent confirmations returned one sandbox order and the saved cart was cleared once. Replaying the review after expiry returned the existing receipt. The live review used the organization price and the database still contained only the sandbox order.

Chromium opened checkout from the storefront, reviewed the saved shipping address and server prices, then recovered the same confirmed receipt after a reload with an unresolved confirmation token.

The billing follow-up verified the saved billing default and same-as-shipping choice in Chromium. The checkout integration check rejected a billing address owned by another account and required a new review after a billing edit. Six concurrent confirmations still produced one sandbox order, with distinct shipping and billing snapshots. The live review returned the selected billing address and the organization's contract price.

## Customer order history — 2026-12-15

`npm run test:checkout` verifies that a confirmed sandbox order appears in the purchaser's history and remains accessible after their buyer membership ends. The check covers search, pagination, saved line prices and simulated shipment updates. A different buyer from the order's organization receives a not-found result for the detail URL. The detail response contains buyer-facing status and tracking fields. Staff-only reasons and address snapshots are kept out of the customer view.

Mobile Chromium verified the path from Your Account through order search to the detail and tracking information.

The filter follow-up verified inclusive Pacific Time dates across the spring daylight-saving transition, one-sided ranges, status and search combinations, and pagination with all filters carried forward. Invalid filters displayed an error without returning order results. Mobile Chromium verified applying and clearing the filters.

The reorder follow-up verified exact supplier and SKU matching, current contract pricing, public pricing after membership removal, and exclusion of inactive items. The cart kept higher existing quantities and unrelated items. Retries left quantities unchanged, and a stale price preview or another account's order could not be saved. Mobile Chromium verified the reorder preview, save and direct link to the cart.

The split-package follow-up verified that two concurrent shipment requests could not allocate more units than the order contained. An identical retry reused the original package. Chromium verified staff package entry and independent delivery updates, and mobile Chromium showed both tracking numbers and the purchaser's progression from partial to full delivery. The checkout regression still showed tracking for earlier single-shipment orders.

## Account preferences, receipts, overview and destinations

After `npm run build`, `npm run test:account-followup` uses a disposable PostgreSQL database and Chromium. A mobile customer saves and reloads their contact preferences, sees recent orders, in-transit packages and active quotes, and follows the quote link into the shopping workspace. The receipt download uses saved order prices and is denied to another user in the same organization. The account overview includes earlier single shipments and omits delivered packages.

The organization checkout check enables a destination policy through the administrator UI. Personal addresses, addresses from another organization, and shipping-only addresses used for billing are rejected for organization checkout. Confirming an older review fails after the policy is enabled or a destination is archived. A fresh review confirms using distinct approved shipping and billing addresses and persists both snapshots. The personal checkout review remains available.

## Code and test quality verification

The [CI workflow](../.github/workflows/ci.yml) runs checkout HTTP tests and Chromium suites for shopping, organization purchasing, account follow-up, and finance against the standalone build. Each suite creates disposable PostgreSQL fixtures. The separate Compose job still exercises Keycloak sign-in, service readiness and database backup and restore.

A GitHub run failed before checkout because the PostgreSQL fixture requested six CPUs from a host with four. The fixture now caps the request at the Docker daemon’s reported capacity, up to six CPUs. [GitHub Actions failure](https://github.com/AviateInc/aviate-supply/actions/runs/52362662579/job/161958336755)

The local baseline passed lint, formatting, TypeScript, all 62 tests at the time, the production build, the auth UI smoke tests, and all five integration suites.

| Area                                | Evidence                                                                                                                                             |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Checkout and purchasing             | Concurrent confirmation, stale reviews, ownership, order history, and organization approval and spend reports.                                       |
| Shopping and accounts               | Cart dialog focus and status messages, quick-order review, quotes, profile photo isolation, delivery destinations, and private receipts.             |
| Finance and supplier reconciliation | Browser checks for scoped finance CSV downloads and analytics. The database tests cover Staples replay, shipment discrepancies, and role boundaries. |
| Dependencies                        | The local npm advisory scan returned zero findings for the current lockfile, including development dependencies.                                     |

The wider LIVE-13 review remains open. Engineering still needs to review the broader test inventory and recovery paths. The [shopping screen-reader walkthrough](shopping.md#screen-reader-acceptance-for-shop-12) and partner recovery exercises have their own acceptance tasks.

### Staples recovery verification

The offline Staples suite injects persistence failures while running against disposable PostgreSQL. Four regression cases exercise these boundaries.

- A PO insert fails before commit. No supplier transmission occurs, the claim rolls back, and a retry sends one PO.
- The mock supplier returns a successful receipt, then the receipt status write fails. The durable attempt stays in `sending` with the original payload ID. Repeating the command returns that attempt without a second transmission. The reconciliation filter finds the attempt once it passes the unresolved-send threshold.
- An order confirmation fails after writing its lines. The header and lines roll back together, and the same confirmation can be delivered again.
- An ASN fails after writing its package quantities. The shipment and quantities roll back together, and the same ASN can be delivered again without duplicating fulfillment.

These cases run through `npm run check`. Live supplier recovery, approved resubmission, and worker crash recovery remain under ST-06 and OPS-03.

### Migration recovery verification

Run `npm run test:migration-recovery` with Docker running. The check uses a disposable PostgreSQL 17 container and temporary copies of the migration CLI and SQL files. It does not require a Next.js build or a running Compose stack.

- Apply the existing migration set and insert a fixture record. Fail a second pending migration after the first changed the schema and fixture record. Verify that both pending migrations roll back together and the original data and checksums survive. The CLI prints applied messages only after commit.
- Correct the unapplied fixture migration and launch two migration commands concurrently. Verify that the advisory lock serializes the runners, each pending migration applies once, and a further replay leaves the ledger unchanged.
- Change the now-applied fixture migration and verify that the CLI rejects its checksum while preserving the ledger and recovered data.

GitHub Actions runs this check before the production build. The test edits fixture copies of migration files, and the repository migrations are append-only.
