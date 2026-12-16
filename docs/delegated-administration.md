# Delegated organization administration

## Available locally

An organization administrator opens Your account > Business accounts > their organization. The page provides buyer/approver role assignment and removal for existing users, private invitations for those two roles, invitation revocation and recent activity. Email delivery and automatic identity registration remain pending; invitation links are shared manually.

Delegated administrators cannot create organizations, grant/remove organization-admin memberships, create/revoke organization-admin invitations, open staff workspaces, or grant platform roles. Platform administrators retain those responsibilities through Admin > Organizations. A Keycloak organization-admin role alone grants no business authority: an enabled, verified user must have an actual organization-admin membership for the specific organization in PostgreSQL.

## Server boundaries

Organization pages and /api/organizations/memberships and /api/organizations/invitations enforce live scope. The /api/admin routes additionally require platform-admin. UI role choices merely reflect these rules; changing a submitted role or organization ID cannot bypass them.

The shared guard checks the acting user's enabled/verified state, locks the organization and rechecks current administrator membership inside the same transaction as each change. All membership and invitation writers use the same organization lock. Reads of private invitation details also check current scope while holding that lock. Existing issuer/email checks, exact request-origin validation, bounded input and transactional audit recording remain in force.

Delegated invitation records retain their issuing authority type. Acceptance/preview verifies the issuing administrator still has enabled, verified administrator membership in that organization. Removing that administrator role through the app automatically revokes their pending delegated invitations and records revocation events in the same transaction. Restoring their role does not resurrect those links. Disabling the issuing user makes outstanding delegated links unavailable until operator action; accepted memberships are unchanged. Existing platform-issued invitations retain their original behavior.

## Validation and remaining work

PostgreSQL tests cover own-organization changes, forged session membership, another organization's existing ID, role escalation, lost/disabled authority, stale invitations, automatic revocation and restoration. Real Keycloak/MFA tests exercise a disposable user without staff roles, verify their account-page controls, and reject staff API access, administrator grants and another organization ID. Test fixtures are removed afterward.

Departments, locations, cost centers, purchasing limits and approval routing are managed in the [organization purchasing workspace](organization-purchasing.md). Complete member pagination, SMTP, identity onboarding, recovery policies and production deployment remain open.
