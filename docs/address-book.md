# Customer address book

## Available locally

Open Your Account > Your addresses to save, edit and remove personal U.S. shipping/billing addresses. Each account can save up to 50 addresses, with a recipient, company, street/unit, city, region, ZIP/ZIP+4, optional phone and delivery instructions. A saved address can be the default for shipping, billing, both or neither. Defaults are explicit choices, not automatic checkout approval.

Creating or updating a default clears the previous default of that type in the same transaction. Removing a default leaves that selection empty; the app does not silently choose another delivery destination. A browser confirmation is required before removal. Saved addresses are not yet connected to checkout selection or accepted orders.

## Validation limits

This increment supports United States addresses, including supported state, territory and military-region codes. It checks required fields, length, ZIP syntax, supported region codes and optional phone formatting. It does not verify that an address exists, is deliverable, is tax-exempt, or is accepted by a supplier or carrier. External postal validation, shipping eligibility/rates and immutable order address snapshots remain checkout work.

## Privacy and consistency

All reads and writes derive ownership from the signed-in account and recheck the enabled/verified application user in PostgreSQL. Supplying another owner ID cannot grant access. Staff roles do not provide access to other customers' personal addresses through this feature. Request-origin checks, bounded JSON and field validation protect mutations. Responses are private with Cache-Control: no-store; address contents are not written to browser persistent storage or diagnostic logs.

Address mutations serialize on the owner row. Each address has a revision; stale edits/deletions fail instead of overwriting newer changes. Moving defaults increments the affected address revisions. Create requests use a stable address ID and original-payload hash to prevent duplicate records after a lost response; repeating an old create does not restore later-edited details/defaults or recreate a deleted address.

Metadata-only audit rows record owner, address ID, action and timestamp. They do not retain copies of names, street addresses, phones or delivery instructions. Audit failure rolls back the business change. Metadata retention and operator access policy remain production work.

The account page refreshes private address data when browser focus/visibility changes and hides it if the signed-in owner changes or cannot be verified. Account addresses are unavailable during an active punchout; buyer delivery details stay within the purchasing session.

## Verification and remaining work

PostgreSQL tests cover ownership (including staff attempting another account), default uniqueness, stale revisions, create replay, caps, disabled users, format errors and audit rollback. The real Keycloak/MFA test creates only synthetic address fixtures, verifies defaults/removal and session persistence, then deletes the fixtures. Anonymous/origin HTTP checks cover the API and protected page.

Postal-service validation, checkout address selection, international addresses, contact preferences, organization destination policies, manual browser/mobile/accessibility acceptance and production deployment remain open.
