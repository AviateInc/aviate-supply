# Aviate Supply

An independent Next.js / Node.js eCommerce platform with PostgreSQL, Redis and Docker. The storefront borrows the navy, white and gold palette and logo from the local Aviate Inc and Aviate RF repositories. It does not share their databases, accounts or runtime.

## Implemented

- Responsive storefront with two million clearly labeled sample listings based on eight designs, server-side search and pagination, category and supplier browsing, price sorting, and product details.
- Persistent guest and account carts, quick ordering, bulk item review, comparison, saved products and versioned cart quotes. Checkout can create sandbox orders when enabled. [Customer shopping](docs/shopping.md)
- PostgreSQL schema for catalog, organizations, supplier sync runs, punchout sessions and immutable order-line snapshots; checksum-protected transactional migration runner.
- Public-catalog Redis cache with a 60-second TTL and PostgreSQL fallback. Public eligibility and price are rechecked against PostgreSQL. Organization prices use database membership checks.
- Disabled-by-default **cXML sandbox**: buyer identity/secret verification, exact HTTPS return allowlists, hashed session tokens, one-time launch, expiry, XML escaping, bounded request bodies and cart return. Multiple buyer profiles supported.
- Supplier adapter contract and explicit Grainger API / Staples cXML integration requirements. Supplier network calls are not implemented without approved specifications.
- Staff Finance workspace for sandbox order analytics, subtotal exceptions and audited CSV exports. [Finance reporting](docs/finance.md)

## Run locally

Node.js 22.13 or newer is required. Node.js 24 is used in Docker.

```powershell
npm ci
npm run dev
```

Open http://localhost:3000. Demo mode works without PostgreSQL or Redis.

```powershell
npm test
npm run typecheck
npm run build
```

## Run the full stack in Docker

Install Docker Desktop with Compose. From the repository directory, install the Node dependencies and run the one-time local auth setup if you haven't already. It prepares `.env` and `.env.local` and preserves existing non-placeholder secrets.

```powershell
npm ci
npm run auth:setup
docker compose up --build -d
docker compose ps -a
Invoke-RestMethod http://localhost:3000/api/health
```

On subsequent starts, run `docker compose up --build -d`. It builds the Node.js app and starts commerce PostgreSQL, Redis, Keycloak and its separate PostgreSQL database. The migration service runs once after commerce PostgreSQL is healthy. The web service starts after migrations succeed and Redis and Keycloak are healthy. In `docker compose ps -a`, expect `migrate` to show `Exited (0)` and `/api/health` to report `database: connected`.

Open the app at http://localhost:3000 and Keycloak at http://localhost:8080. Published ports bind to loopback, including commerce PostgreSQL on 5433 and Redis on 6380. `docker compose down` stops the stack. The named volumes `postgres-data` and `keycloak-data` retain both databases across restarts.

For host-run Next.js with containerized dependencies or for first sign-in, see [Keycloak setup](docs/keycloak.md).

## Live catalog and transactions

The demo catalog contains **2,000,000 listings** generated from the existing sample designs. The storefront loads 24 at a time, with search, supplier and category filters, sorting, and a page-number jump. The original products retain their IDs, prices, and artwork. Generated listings have stable IDs and demo SKUs, so they can stay in a cart across pages and reloads. Pagination calculates the requested range directly and works without seeding PostgreSQL or loading all the listings into memory.

`CATALOG_MODE=live` reads active PostgreSQL products with indexed search and cursor pagination. Apply the catalog browsing migration before loading a large live catalog. The first unfiltered public page uses the existing Redis cache with a PostgreSQL fallback. No live supplier catalog is seeded by this project.

Live checkout returns HTTP 503 until payment, tax, shipping, authentication and order acceptance are implemented. The purchase-order endpoint returns HTTP 501 and never acknowledges receipt as acceptance. Sample SKUs must never enter supplier systems.

### Internal order sandbox

Apply the database migrations to a local test database. Set `CATALOG_MODE=demo` and `SANDBOX_ORDERS_ENABLED=true` in `.env.local` and restart the local app. Sign in as a platform administrator and save a synthetic shipping address. The same-origin endpoint `POST /api/admin/sandbox-orders` uses that session and accepts JSON with a new UUID `requestId`, your saved `addressId` and `addressRevision`, `expectedSubtotalCents`, and `items` containing demo product IDs and quantities. For example, two units of `safety-glasses` have a subtotal of `2490` cents.

For Docker, set `SANDBOX_ORDERS_ENABLED=true` in `.env` and run `docker compose up --build -d web`. Compose uses the demo catalog. The feature is disabled by default.

A successful request creates a sandbox order, shipping and line snapshots, and one pending sandbox fulfillment record per supplier in a single transaction. Retry with the same request ID and order details to get the original order back. There is no payment capture or supplier dispatch. The DOE and NASA JPL buyer PO endpoints and partner-specific workflows require their respective onboarding specifications.

#### Simulate supplier updates

Open **Sandbox orders** in the staff workspace at `/admin/sandbox-orders`. Search by order ID, SKU, product name or supplier. Open an order to see its saved lines, each supplier's current status and event history, and the available simulated updates. Use synthetic rejection reasons and tracking details.

After acknowledging a supplier, use **Record package** to enter a carrier, tracking number and quantities from the unshipped lines. Mark delivered packages individually. The purchaser can follow each package from **Your Orders**. Migration `017` adds the package and allocation tables.

Use the same platform-admin session to send JSON via `POST /api/admin/sandbox-orders/fulfillment`. Start with the `orderId` from the order receipt and choose one of its queued suppliers. Send `orderId`, `supplier` (`Grainger` or `Staples`), a new UUID `eventId`, and the next `status`. Each supplier advances independently.

| Current supplier status | Next status    | Additional fields                                                        |
| ----------------------- | -------------- | ------------------------------------------------------------------------ |
| `queued`                | `acknowledged` | None                                                                     |
| `queued`                | `rejected`     | `reason`                                                                 |
| `acknowledged`          | `shipped`      | `carrier` and `trackingNumber` for the existing whole-shipment API.      |
| `shipped`               | `delivered`    | None. The delivery event inherits the shipping event's tracking details. |

The same endpoint accepts `package-shipped` with `orderId`, `supplier`, a new UUID `packageId`, carrier, tracking number and `items` containing `orderItemId` and `quantity`. Send `package-delivered` with `orderId`, `supplier` and the existing `packageId` to record delivery. New events and package updates return HTTP 201, and identical retries return HTTP 200. The legacy event response includes `currentStatus` for the whole-shipment flow. A request that reuses an identifier with changed details, exceeds unshipped quantities or skips a required step returns HTTP 409.

## Procurement development

Read [buyer research](docs/buyer-systems.md), [architecture](docs/architecture.md), [punchout sandbox](docs/punchout-sandbox.md) and [project plan](docs/project-plan.md).

The punchout sandbox deliberately requires test deployment mode and demo catalog mode. It is not partner-certified or production-ready. Customer pricing, approved UOM/UNSPSC values, buyer-specific extrinsics, PO receipt, invoice/ASN workflows and compatibility certification remain to be implemented against partner specifications.

For faster development, keep a local checkout on this machine. Dependency extraction on the current network share is substantially slower. The initial build was validated from a source-identical temporary local copy; generated dependencies and build files are not part of the delivered source.

## Appearance

Use the sun/moon control in the storefront or procurement header to switch between light and dark mode. The initial mode follows the system preference. An explicit choice is saved in this browser and applied before the page paints on later visits.

## Code quality

ESLint uses the Next.js Core Web Vitals and TypeScript rules. Prettier and EditorConfig enforce four spaces, UTF-8 and LF line endings. Generated files, the dependency lockfile and immutable SQL migrations are excluded from formatting.

```powershell
npm run lint
npm run lint:fix
npm run format
npm run format:check
npm run check
```

`npm run check` runs linting with zero warnings allowed, formatting validation, TypeScript and the test suite. Production builds remain a separate `npm run build` step.

The GitHub Actions CI workflow runs on pull requests to `main` and pushes to `main`. It installs the locked dependencies on Node.js 24, runs `npm run check`, builds the production app, and tests the standalone server with `npm run test:auth-ui`. CI uses its Git baseline to protect existing SQL migrations. Append a new numbered migration when the schema needs to change. To check a committed range locally, run `node scripts/check-migration-history.mjs <baseline-commit-sha>`.

After those checks pass, CI starts a disposable full Compose stack. It checks commerce PostgreSQL health, runs the storefront smoke tests, exercises Keycloak sign-in and MFA in Chromium, and rehearses restoring both PostgreSQL databases. The job uses generated local credentials and removes the containers and volumes at the end. The app runs on the runner's loopback address during the job. It has no hosted preview URL.

### Platform readiness

Platform administrators can open **Platform status** from the staff workspace to see PostgreSQL, Redis, and Keycloak checks and when the checks last ran. The unauthenticated `/api/ready` endpoint returns only the overall status. It returns HTTP 200 for `ready` or `degraded`, and HTTP 503 when PostgreSQL or Keycloak cannot meet the app's configured requirements. A Redis outage is degraded because catalog reads can fall back to PostgreSQL. Both views reuse probe results for up to five seconds. The existing `/api/health` endpoint continues to report commerce database connectivity.

### Local development origins

The development server accepts `localhost` and explicitly permits `127.0.0.1` for Next.js client resources. Without the latter, Next.js can serve the page while rejecting JavaScript with HTTP 403, leaving controls such as the theme switch inactive. Restart the dev server after changing this configuration and reload the page.

With `npm run dev` already running, use `npm run test:dev-origin` to check both hosts with browser-style Origin and Referer headers. Set `DEV_PORT` when using a port other than 3000. This network check is separate from `npm run check` because it requires a running development server.

## Keycloak account access

The application includes Keycloak OIDC sign-in, an account profile, encrypted server-side sessions and a branded navy/gold login theme. See [Keycloak setup and verification](docs/keycloak.md) for local configuration, sign-in testing and production requirements.
