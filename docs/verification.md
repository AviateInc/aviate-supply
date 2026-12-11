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
