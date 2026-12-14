# Organization pricing

The live storefront uses public USD prices from `products` and optional per-product overrides from `organization_product_prices`. Migration `014` stores the organization, product ID, and unit price in integer cents. An active product without an override keeps its public price. Load approved overrides through the database with the applicable organization ID and product ID. The benchmark uses synthetic prices in a disposable database.

An account with one buyer membership opens the catalog with that organization's pricing. Accounts with several buyer memberships start with public pricing and can choose an organization. The storefront selector also allows public pricing. The choice travels with the catalog URL and cart requests, so separate tabs can use separate pricing contexts. The account cart retains product IDs and quantities and is repriced for the selected context.

Only a current buyer membership grants access to an organization's prices. Guests and ineligible catalog readers get public pricing. PostgreSQL checks membership when reading private prices, and the catalog shares only its public page through Redis. Search, price sorting, catalog pagination, product lookup and the cart use the same authorized pricing context. Demo and sandbox punchout use the existing sample prices.

The live cart can verify a quote before tax and shipping. `POST /api/checkout/quote` recalculates line prices from product IDs and quantities and reports changed subtotals with HTTP 409. An explicitly selected organization requires buyer membership for the quote. Live order acceptance remains a separate milestone.

Run `npm run build` followed by `npm run test:organization-pricing` with Docker running. The benchmark uses PostgreSQL, Redis, and buyer accounts with different prices for the same SKU. It checks catalog and cart isolation under concurrent requests, public cache contents, effective-price pagination, quote revalidation, and membership removal.
