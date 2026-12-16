# Customer shopping

- **Categories & brands** opens the catalog directory. Each category, subcategory, supplier and brand opens a filtered storefront. Search accepts product keywords, SKU prefixes and manufacturer part-number prefixes. Live mode also filters on supplier-reported availability.
- Product pages show order units, pack sizes and supplied specifications, documents, certifications, variants and alternatives. A purchaser can choose a listed alternative. Out-of-stock and backordered products cannot be added or checked out.
- **Compare** shows up to four products side by side. Signed-in shoppers can save products to their private shopping list. **Save for later** on a cart line saves its exact quantity and removes the line in the same transaction. Shoppers can explicitly add a saved product back to their cart.
- **Quick order** accepts an exact SKU or part number. Use a CSV or TSV file or paste up to 100 rows in the review form. Fields are SKU or part number, quantity, and optional supplier. Review matches, choose the intended product when a code matches several, and add selected lines in one cart update.
- Under **Shopping list and quotes**, request a merchandise quote from an eligible saved cart. A quote stores immutable line prices, quantities and the buying context for seven days. Request an updated version from the current cart without changing the previous record. Only the latest unexpired version can start checkout review. Conversion verifies ownership, organization membership, current price and availability. It restores the items to an empty cart or reuses an identical cart. Checkout rechecks merchandise pricing using the normal review workflow. Staff-negotiated quotes and live order acceptance have their own roadmap items.
- At sign-in the account cart loads first. Shoppers can explicitly merge browser items, keeping the higher quantity for matching products, or discard those browser items. Punchout carts remain separate.

## Approved supplier data

Migrations `018` and `019` add catalog fields and account shopping records. Load approved catalog listings and metadata after Grainger and Staples grant access. Existing live rows without supplier inventory or price timestamps display the information as unavailable. Demo listings carry sample prices.

Store verified attributes and links in `products.shopping_details` using `imageUrl`, `specifications`, `documents` (an array of name and URL), `certifications`, `shippingRestrictions`, `leadTime`, `availabilityUpdatedAt` and `substituteIds`. Links require HTTPS. Use `pack_size` for units per package and `minimum_order` and `order_multiple` for quantities of the order unit. Set `price_updated_at` only when a supplied price has a known effective timestamp. A `contract_only` item is visible only to an eligible organization buyer with an override for that product. Keep supplier cost and margin outside customer catalog data.

## Verification

- `npm run check` includes database coverage for scoped pricing and purchase eligibility, pack quantities, saved-list ownership, and quote replay, versions, expiration and price changes.
- After `npm run build`, run `npm run test:shopping` with Docker and Playwright Chromium installed. It starts isolated PostgreSQL and standalone app instances. The browser checks fixture catalog navigation and product details, keyboard search, comparison table semantics, CSV review, save-for-later, checkout from a quote, dialog focus, responsive layout and theme persistence.
- The catalog load benchmark completed 280 requests against two million synthetic live-mode rows with zero failures. The organization pricing benchmark completed 72 concurrent-scenario requests with zero failures. The checkout regression exercised sandbox checkout, tracked orders and reorder.

Hands-on screen-reader acceptance and verification using approved Grainger and Staples listings remain open.
