# Aviate Supply project plan

## Accepted direction

Separate modern, sleek Aviate Supply eCommerce platform with visual cues from aviateinc and aviaterfcm. Next.js, Node.js, PostgreSQL, Docker and Redis. Conventional customer shopping plus organizational punchouts intended for DOE-related buyers and NASA JPL. Grainger API integration and Staples cXML file integration. Multiple purchasing systems must be accommodated; exact buyer systems and accounts are not yet supplied.

## Current implementation

- [x] Separate codebase and Aviate visual foundation
- [x] Responsive sample catalog, search, categories, sorting and product details
- [x] Persistent cart and server-priced demonstration checkout
- [x] PostgreSQL schema and append-only migration checksums
- [x] Public catalog Redis cache with fallback
- [x] Docker/Compose configuration
- [x] Configurable cXML sandbox setup, launch and return routes
- [x] Grainger/Staples adapter interface and integration inventory
- [x] Initial DOE/PNNL/Hanford/JPL public-source research
- [ ] Real PostgreSQL/Redis/container verification on a Docker-enabled machine
- [ ] Buyer sandbox end-to-end testing and partner acceptance

## Next: commerce and accounts

- [ ] Customer and organization accounts; permissions and admin access
- [ ] Persisted carts, addresses, saved lists, quotes and order history
- [ ] Catalog administration, supplier SKU mappings and pricing/margin rules
- [ ] Server-side catalog pagination, full-text search and scale benchmark
- [ ] Tax/shipping calculation, payment provider and transactional email
- [ ] Durable order capture, inventory validation, refunds and returns

## Next: supplier connections

- [ ] Confirm Grainger API authentication, catalog rights, account pricing, product schema, image rights and quotas
- [ ] Confirm Staples actual catalog file schema, cXML document types, file transfer, acknowledgments and invoice/ASN scope
- [ ] Implement staged ingestion, validation, reconciliation, update/delete rules and sync monitoring
- [ ] Validate real product units, classifications, availability, taxes and freight
- [ ] Implement durable supplier fulfillment only after accepted customer orders/POs

## Next: organizational purchasing

- [ ] Identify DOE-related buyer entities/sites and approved supplier enrollment paths
- [ ] Obtain PNNL PeopleSoft/cXML onboarding package if PNNL is an intended account
- [ ] Obtain Hanford/SCMC technical requirements for the specific prime contractor if applicable
- [ ] Confirm JPL platform, protocol, contract entity and service destination
- [ ] Extend protocol adapters for confirmed additional systems
- [ ] Customer-scoped catalog/pricing, contract extrinsics, cart edit/inspect and approved classification mappings
- [ ] Authenticated PO receipt/deduplication, acknowledgments, shipment and invoicing
- [ ] Buyer certification and sandbox-to-production credential separation

## Production acceptance

- [ ] Owner accepts desktop/mobile storefront and accessibility behavior
- [ ] Security and organization-isolation checks
- [ ] Load tests against agreed catalog size and latency targets
- [ ] Production hosting, HTTPS, monitoring, restore drill and incident ownership
- [ ] End-to-end authorized payment/PO → supplier → shipping → invoice acceptance

Implementation, local verification, deployment and partner acceptance are distinct statuses. This foundation is not a production launch.
