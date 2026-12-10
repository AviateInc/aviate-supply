# Durable customer carts

## Available locally

Signed-in customers' personal carts are stored in PostgreSQL and loaded from /api/cart. Guest carts remain in the browser. The cart drawer shows loading/saving/account status and any unavailable items. No account-cart contents are copied into browser persistent storage. Focus/visibility refreshes retrieve the current account cart; failed account-cart reads do not fall back to overwriting it with a guest cart.

A nonempty guest cart produces an explicit choice: merge it into the account cart or discard the guest items. Matching products retain the higher quantity, rather than adding the two quantities. The guest snapshot has a stable merge ID; the server records a payload hash and receipt so a lost response can be retried without duplicating quantities or restoring later-removed items. Guest storage is cleared only after a successful response and only if another tab has not changed that guest snapshot. Existing version-1 guest carts migrate to the version-2 guest envelope.

## Integrity and ownership

The server derives the owner from the authenticated HttpOnly session and checks the enabled, verified application user. A request's owner ID is only a stale-account check: supplying another ID cannot grant access. Demo and live catalogs use separate namespaces, and every write binds the expected catalog mode. No organization/contract pricing or shared organization cart is implied by this personal-cart increment.

Replacements require the latest cart revision and lock the account-cart row. A stale tab receives a conflict instead of silently overwriting newer data; the storefront retrieves the latest saved cart for review. Guest merges run under the same lock and commit their receipt atomically with the cart. Existing quantities/prices submitted from the browser cannot override server catalog prices. Limits are 100 distinct items and quantities from 1 through 999.

Unavailable/deactivated stored items are retained for review and removal, not silently dropped or assigned a fabricated price. New items and quantity increases require an active catalog product. The server resolves selected live product IDs directly, including those outside the initial storefront slice. Subtotals use integer cents from current public catalog data; unavailable lines block the displayed total/checkout until reviewed. Real price/availability/freight revalidation before accepting an order remains checkout work.

## Punchout and checkout boundaries

An active punchout uses its existing buyer-session browser namespace. The account-cart API rejects active punchout sessions, and the client does not merge guest/account carts into them. A returned punchout cart remains a requisition, not an order.

Demo checkout remains demonstration-only: it does not charge, create a durable order, or transmit supplier orders. A successfully validated demo checkout clears the saved account cart through a version-checked write. Mutating controls are disabled while a checkout/save is in progress. Live checkout remains disabled.

## Verification and remaining work

In-process PostgreSQL tests cover ownership, separate catalog modes, version conflicts, quantity/item limits, unavailable-item handling, merge replay and receipt-write rollback. Real Keycloak/MFA verification saves a cart, checks server pricing and stale/foreign-owner rejection, exercises a guest merge, then confirms the cart survives provider logout and a new MFA session. Anonymous/origin HTTP checks cover the cart API. Synthetic fixture carts are removed during cleanup.

Manual browser/mobile and multiple-device acceptance, organization-scoped prices/carts, live supplier availability, retention of old merge receipts, saved lists, order persistence and production deployment remain separate work.
