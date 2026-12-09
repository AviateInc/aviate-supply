# Aviate Supply

An independent Next.js / Node.js eCommerce platform with PostgreSQL, Redis and Docker. The storefront borrows the navy, white and gold palette and logo from the local Aviate Inc and Aviate RF repositories. It does not share their databases, accounts or runtime.

## Implemented

- Responsive storefront with eight clearly labeled sample products, original product illustrations, search, supplier/category filters, price sorting and product details.
- Persistent browser cart, quantity editing and server-priced **demo checkout**. No payment, durable order or supplier transaction occurs.
- PostgreSQL schema for catalog, organizations, supplier sync runs, punchout sessions and immutable order-line snapshots; checksum-protected transactional migration runner.
- Public-catalog Redis cache with a 60-second TTL and PostgreSQL fallback. Customer-specific prices must use separate scoped keys; they are not implemented.
- Disabled-by-default **cXML sandbox**: buyer identity/secret verification, exact HTTPS return allowlists, hashed session tokens, one-time launch, expiry, XML escaping, bounded request bodies and cart return. Multiple buyer profiles supported.
- Supplier adapter contract and explicit Grainger API / Staples cXML integration requirements. Supplier network calls are not implemented without approved specifications.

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

## Docker / PostgreSQL / Redis

Install Docker Desktop with Compose. Copy `.env.example` to `.env`, replace `POSTGRES_PASSWORD` with a random password, then:

```powershell
docker compose up -d postgres redis
docker compose run --rm migrate
docker compose up --build web
```

Only loopback ports are published. The app is http://localhost:3000; host PostgreSQL is port 5433 and Redis is port 6380. Data is retained in the named PostgreSQL volume. Redis contains disposable cache entries. Compose overrides host connection URLs with service URLs for the web container.

For local Next.js with containerized data services, copy `.env.example` to `.env.local` and set the same password in `DATABASE_URL`. For a direct migration, environment variables must be available to the process: `node --env-file=.env.local --import tsx scripts/migrate.ts`.

The local PostgreSQL, Redis and Keycloak services were verified healthy on December 9, 2026, with migrations and a real-provider identity lifecycle test passing. Redis outage behavior and full commerce integration remain separate checks. See [Keycloak setup](docs/keycloak.md).

## Live catalog and transactions

`CATALOG_MODE=live` reads active PostgreSQL products, capped at 200 for the first merchandising slice. It never falls back to sample data on a database failure. Search/filtering is client-side in this first slice. Full catalog pagination, indexing and supplier ingestion are planned before large imports. No live catalog is seeded by this project.

Live checkout returns HTTP 503 until payment, tax, shipping, authentication and order acceptance are implemented. The purchase-order endpoint returns HTTP 501 and never acknowledges receipt as acceptance. Sample SKUs must never enter supplier systems.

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

### Local development origins

The development server accepts `localhost` and explicitly permits `127.0.0.1` for Next.js client resources. Without the latter, Next.js can serve the page while rejecting JavaScript with HTTP 403, leaving controls such as the theme switch inactive. Restart the dev server after changing this configuration and reload the page.

With `npm run dev` already running, use `npm run test:dev-origin` to check both hosts with browser-style Origin and Referer headers. Set `DEV_PORT` when using a port other than 3000. This network check is separate from `npm run check` because it requires a running development server.

## Keycloak account access

The application now includes Keycloak OIDC sign-in, an account profile, encrypted server-side sessions and a branded navy/gold login theme. See [Keycloak setup and verification](docs/keycloak.md) for the optional identity Compose stack, local configuration and remaining production requirements. Authentication stays disabled until configured; no Grainger API credentials are provisioned by this feature.
