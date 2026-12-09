# Keycloak identity integration

## Delivered code

Aviate Supply uses Keycloak OIDC Authorization Code + S256 PKCE, state and nonce, implemented with `openid-client`. ID token signatures are checked against the configured issuer's JWKS, including issuer/audience/expiry checks. An unverified email is rejected. The app never collects or stores a Keycloak password.

Sign-in is at `/sign-in`, the protected profile is `/account`, and the header has an Account link. The navy/gold/light/dark styling extends to a custom Keycloak login theme for sign-in, verification, recovery and MFA forms. The theme inherits Keycloak's templates rather than replacing credential form logic. The Keycloak security/account console remains its standard interface in this initial integration.

Successful sign-in creates a PostgreSQL user keyed by issuer + subject and a server-side session with a random opaque HttpOnly, SameSite=Lax cookie (Secure on HTTPS). Only the session-token hash is stored. Refresh tokens are encrypted at rest with the application authentication secret, never returned by the session API or stored in browser local storage. Role claims come from the dedicated application-role mapper; organization membership comes from PostgreSQL, not email/domain claims.

Sessions have an eight-hour absolute lifetime and a 30-minute idle limit. Token refresh is serialized with a session-row lock and updates trusted role/profile claims. A revoked/disabled identity is rejected on the next refresh; a disabled application user is rejected immediately. Signed Keycloak back-channel logout immediately revokes matching application sessions. Logout tokens require the configured issuer, audience, signature, recent issue time, event claim and session or subject; replay receipts prevent an old notification from revoking a later session. Role removal is re-evaluated on token refresh. Application logout deletes the local session, attempts refresh-token revocation and redirects to the provider logout page; Keycloak may request confirmation. Provider failure ends the local session and displays the remaining provider-session limitation.

## Local setup

Prerequisite: Docker Desktop with Compose. On December 9, 2026, the local Keycloak, identity PostgreSQL, commerce PostgreSQL and Redis services started healthy, all commerce migrations applied, and a real-provider HTTP test passed sign-in, role mapping, durable sessions, back-channel logout and application logout. Theme assets loaded successfully; visual browser and owner acceptance remain pending.

From the repository directory:

```powershell
npm ci
npm run auth:setup
docker compose -f compose.yaml -f compose.auth.yaml up -d --wait postgres redis keycloak
docker compose run --rm migrate
npm run dev
```

Use the configured `APP_ORIGIN`, normally http://localhost:3000. Keycloak is at http://localhost:8080. The sign-in page canonicalizes alternate local hostnames so the login transaction and callback share a cookie host. Do not mix `localhost` and `127.0.0.1` inside a single login flow.

`auth:setup` generates random local secrets in ignored `.env` and `.env.local` files, preserving non-placeholder values. It refuses to reconcile conflicting existing identity values automatically. It does not start a server, create a Keycloak user or apply a migration. Do not use its local HTTP settings for a production deployment. If the application is already running, prepare services/migrate first and restart it after configuration.

The identity database has its own service, volume, database name and database user. It does not share the commerce database. The initial realm has no seeded users and no default privileged role. Bootstrap administrator username/password are in `.env`; they are not committed or printed by setup.

### First test account

1. Open the Keycloak Admin Console and sign into `master` using the bootstrap credentials from `.env`.
2. Select the `aviate-supply` realm and create a test user with a valid email, verified-email flag and a password. Mark email verified manually only for your controlled development test account, or configure SMTP and complete the actual verification email.
3. Open Aviate Supply's Account link and sign in. Verify profile identity and sign out.
4. Confirm the account's business memberships are empty until an authorized administrator provisions them in PostgreSQL. No membership or staff role is derived from email.
5. Test incorrect credentials, cancellation, expired login state, session expiry, refresh and provider logout before production acceptance.

Self-registration is disabled in the initial realm. Configure SMTP for verification/recovery before enabling public registration. Client roles can be assigned in Keycloak, but this integration does not expose business administration screens or auto-enable privileged application functions. Password plus Microsoft Authenticator-compatible TOTP is required for all realm users locally. The branded setup page guides first-time enrollment. See [mfa.md](mfa.md) for setup, rollout and supervised recovery; production and physical-phone acceptance remain pending.

### Running the app in Docker

After the same setup and migration:

```powershell
docker compose -f compose.yaml -f compose.auth.yaml up --build web
```

The override maps server-to-Keycloak traffic to the internal Docker origin while retaining the public issuer for token validation and browser redirects. Discovery/token/JWKS endpoints remain restricted to the configured identity origin. The base Compose file still works for the non-identity demo without the identity override.

Realm import runs only when the realm does not already exist. Editing the JSON does not update an existing realm: apply changes deliberately through the Admin Console/API. Do not delete the identity volume just to pick up configuration changes.

## Theme

- `keycloak/themes/aviate-supply/login/theme.properties` extends the pinned release's `keycloak` login theme.
- `resources/css/aviate.css` supplies app colors, typography, form controls, focus indicators, mobile layout and gold scrollbars.
- `resources/img/Aviate_gold.png` is an unchanged copy of the supplied app logo.
- `resources/js/aviate-theme.js` accepts only light/dark from the authorization request, then saves that appearance preference on the Keycloak origin. It never stores tokens. Login, recovery and MFA pages can also switch appearance directly.
- Caching is disabled only in the local Compose override. Use a built immutable theme and normal caching in production.

## Environment

| Variable                                             | Purpose                                                                                                                |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `AUTH_ENABLED`                                       | Explicitly enable account authentication. Default is disabled.                                                         |
| `APP_ORIGIN`                                         | Canonical external app origin; exact callback/logout and form-origin boundary.                                         |
| `AUTH_SECRET`                                        | Random application encryption secret, at least 32 characters; changing it invalidates existing encrypted state/tokens. |
| `KEYCLOAK_ISSUER`                                    | Exact public realm issuer, not the token endpoint.                                                                     |
| `KEYCLOAK_CLIENT_ID`                                 | Confidential application client identifier.                                                                            |
| `KEYCLOAK_CLIENT_SECRET`                             | Server-only client secret matching the imported client.                                                                |
| `KEYCLOAK_ALLOW_HTTP`                                | Explicit local HTTP exception, restricted to loopback public URLs.                                                     |
| `KEYCLOAK_INTERNAL_ORIGIN`                           | Optional server transport override for Docker; not a different trusted token issuer.                                   |
| `KEYCLOAK_POSTGRES_PASSWORD`                         | Identity database password, separate from commerce.                                                                    |
| `KEYCLOAK_ADMIN_USERNAME`, `KEYCLOAK_ADMIN_PASSWORD` | Local bootstrap operator credentials; not customer credentials.                                                        |

Never log authentication query strings/codes, cookies, token responses, client secrets or encrypted token payloads. Restrict local `.env` files to the intended developer. Use production secret management, HTTPS and dedicated environment configuration before release. Run `npm run auth:cleanup` periodically to purge expired/idle sessions and expired logout replay receipts. Scheduling this cleanup remains operational work.

## Grainger boundary

This integration establishes Aviate customer/staff identity. It does not obtain Grainger API authorization or assert Grainger trusts Aviate-issued tokens. Grainger's required issuer/realm, grant, audience/scopes, service credentials and partner test package remain onboarding requirements (ID-12 through ID-17 in the project plan).

## References

- [Keycloak container configuration](https://www.keycloak.org/server/containers)
- [Keycloak realm import and environment placeholders](https://www.keycloak.org/server/importExport)
- [Keycloak theme customization](https://www.keycloak.org/ui-customization/themes)
- [openid-client](https://github.com/panva/openid-client)

## Automated verification

`npm test` includes signed mock-provider protocol tests and an isolated in-process PostgreSQL engine for migration/session lifecycle tests. These verify PKCE/state/nonce handling, token signature/audience/expiry rejection, email verification, issuer mismatch, encrypted state isolation, membership permissions, session rotation, account suspension, idle/absolute expiry and logout revocation. They do not certify the actual Keycloak image or prove multi-instance/container/network behavior.

After `npm run build`, `npm run test:auth-ui` starts a temporary built-app instance on an available loopback port, verifies anonymous/configuration/error boundaries and styled-page delivery, then stops that instance. It does not start or stop the developer's normal server. Visual browser acceptance remains separate.

Changing `AUTH_SECRET` makes existing encrypted state unusable. For an immediate global application-session reset during an operator-managed rotation, revoke existing `auth_sessions` as part of that procedure; do not rely on waiting for the next token refresh.

### Local runtime verification

Run `npm run auth:check` for secret-safe Docker, discovery and migration readiness checks. With the stack and app available, `npm run test:keycloak` creates a temporary local test identity, verifies real-provider sign-in, supplied theme assets, buyer role mapping, database sessions, provider back-channel logout and app logout, then removes its test identity. It reuses an existing app server or stops only the temporary server it starts. It requires the local bootstrap credentials in ignored `.env`; it does not print them or create a permanent customer account.

The default back-channel address reaches a host-run app through `host.docker.internal:3000`. Set `KEYCLOAK_BACKCHANNEL_LOGOUT_URL` before the first realm import when using another port or running the app in Docker (for example, `http://web:3000/api/auth/backchannel-logout`). Existing realms require an explicit Admin Console/API client update.
