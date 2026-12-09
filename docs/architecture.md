# Architecture

## Separation and stack

This workspace is the standalone Supply application. Next.js App Router supplies the React interface and Node.js route handlers; a second Express server is unnecessary at this stage. PostgreSQL owns durable commerce data. Redis is a bounded, disposable cache. Docker Compose supplies app, database and cache services. There are no shared credentials, data tables or application dependencies with older Aviate applications.

## Data flows

1. **Customer shopping:** storefront → public catalog → browser cart → server repricing → demonstration result. Production payment/order capture is a later boundary.
2. **Buyer punchout:** procurement system → authenticated cXML setup → scoped browser session → cart → cXML browser POST to an exact approved return URL → buyer requisition/approval. This is never supplier fulfillment authorization.
3. **Accepted PO (planned):** authenticate buyer → validate buyer account and approved PO version/line amounts → deduplicate → persist immutable order and line snapshots → durable fulfillment queue → supplier-specific orders → acknowledgments → shipment → invoice reconciliation.
4. **Catalog ingestion (planned):** supplier adapter → staged source records → validation and rights/pricing checks → PostgreSQL upsert → invalidate/version public catalog cache. Do not make buyer page rendering depend on supplier API availability.

## Buyer profiles

Profiles are per buyer account and procurement environment, not a single global DOE configuration. The sandbox currently configures From, Sender and To credential domain/identity, secret and return URLs separately for each profile. Planned additions include protocol family, endpoint path, catalog and contract access, currency, pricing context, UOM/UNSPSC mapping, line and header extrinsics, shipping policy, tax treatment, PO authentication and test fixtures.

cXML is the first protocol because PNNL confirms it. Oracle native XML, OCI, SAP Ariba and JAGGAER compatibility are candidate adapter work, not implemented or confirmed for these accounts. Only add profiles after a buyer supplies its protocol and onboarding requirements. PeopleSoft, Oracle and procurement networks can impose additional conventions even where they share cXML.

## Prices and caching

Amounts are calculated server-side using integer cents; client-supplied prices are ignored. The current cache is public USD catalog data only, with key `catalog:public:usd:v1` and a 60-second expiry. Any organization or contract prices must include organization, contract, currency and catalog version in cache keys. Issued quotes and accepted order lines must preserve the original amounts. Redis must never become the order system of record.

## Security and operations work before launch

Implement customer sign-in and role/organization authorization, protected administration, audited credential rotation, rate limits/WAF rules, hardened headers/CSP, signed or scoped integration authentication, alerting, durable job retry/dead-letter handling, backup/restore rehearsal and order reconciliation. The sandbox compares hashed secrets in constant time and stores only session-token hashes. Do not log cXML bodies, credentials, buyer cookies or launch URLs. Purge expired sessions using an operations job; one is not installed yet.

No buyer identity grants an account, contract or purchasing authority by itself. Verify onboarding and PO authority independently. Browser return retry is supported until session expiry and can produce a repeated requisition in the buyer system; buyer-side deduplication/acknowledgment behavior must be agreed during certification.

## Identity architecture

Keycloak is the selected OAuth 2.0 / OpenID Connect identity platform. The code now includes OIDC login/callback/logout, server-side encrypted-token sessions, a protected account page, explicit role/membership helpers, an optional Keycloak/PostgreSQL Compose stack and an Aviate login theme. The real Keycloak container, theme and complete service-backed flow still need runtime acceptance. See identity checklist ID-01 through ID-17 in [project-plan.md](project-plan.md).

Interactive customer/staff sign-in uses OIDC Authorization Code with PKCE and server-managed application sessions. Application roles and organization memberships must be enforced by the Next.js server and database queries. Privileged roles require MFA and audited administration. Keycloak needs its own PostgreSQL database/user, environment separation and recovery procedures; Redis remains disposable and must not become the durable identity or order store.

Grainger API authorization is a separate trust boundary. The owner identifies OAuth 2.0 / Keycloak as a Grainger requirement; obtain the partner-approved issuer, grant, audience, scopes and account mapping before choosing the integration flow. Do not assume Grainger accepts Aviate-issued tokens. Keep integration service identities and secrets separate from customer/staff logins. Punchout setup authentication remains buyer-specific and must map into organization authorization without granting platform administration.

Implementation details, test coverage and startup instructions are in [keycloak.md](keycloak.md). Signed back-channel logout and local real-provider lifecycle checks are implemented. Required password + Microsoft Authenticator-compatible TOTP is configured locally for all realm users. Grainger authorization, physical-phone and recovery acceptance, visual acceptance and operational deployment remain separate work.
