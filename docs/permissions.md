# Staff and organization access

## Implemented locally

The account page links to /admin only for staff roles. Every staff page independently loads the server session and checks permissions. Navigation does not grant access. Unknown roles and customer/organization roles have no staff permissions.

| Keycloak application role                     | Current access                                                                                                      |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| support                                       | Staff overview and read-only organization directory                                                                 |
| catalog                                       | Staff overview; catalog workspace marked coming next                                                                |
| fulfillment                                   | Staff overview; order workspace marked coming next                                                                  |
| finance                                       | Staff overview, sandbox finance reporting, audited finance CSV exports and sample analytics                         |
| platform-admin                                | Staff overview, directory, audited organization creation/membership management and visibility of planned workspaces |
| customer, buyer, approver, organization-admin | Account and explicitly assigned business accounts; no staff access                                                  |

Assign staff roles deliberately through the aviate-supply-web client in Keycloak. There is no self-service privilege assignment. Finance reads and downloads require the explicit `finance:read` and `finance:export` permissions, assigned to finance and platform administrators. The dedicated finance role has access to reporting data without customer contact or address details. Token role changes reach an existing session on refresh. Operator offboarding must revoke provider sessions through back-channel logout and remove roles. Required password plus TOTP MFA protects realm users locally. [Finance reporting](finance.md) · [MFA](mfa.md)

## Business-account boundaries

The account page links to /account/organizations/[id]. Each request rechecks membership and the acting user's enabled status in PostgreSQL. A Keycloak organization-admin role alone cannot grant membership. Nonmembers, including platform staff, receive the same not-found response for an inaccessible account.

Buyers and approvers see their account name and own roles. An organization-admin membership additionally permits reading that organization's member names, emails and roles. Membership is checked again within the member query. Member details are limited to the first 100 with a visible notice; delegated organization-administrator management and full member pagination remain future work.

The staff directory lists organization names, kinds and distinct member counts in pages of 25; it does not return member identities. No revenue/order metrics are fabricated. Platform-admin membership changes are available through the audited management extension below. Email invitations, catalog edits and order actions remain unavailable.

## Verification and remaining acceptance

Automated PostgreSQL tests cover fabricated cross-organization session claims, missing/deleted membership, disabled users, member-detail restrictions and staff role separation. The real Keycloak test additionally verifies buyer denial and support access to staff pages. The built-app UI check covers anonymous redirects. Visual/mobile/keyboard and physical-phone MFA acceptance, audited membership provisioning and future action-level permissions remain open.

## Organization management extension

Only platform-admin has organizations:manage. Organization creation and existing-user role changes are now available with transactional audit records. Support remains read-only; organization-admin cannot grant platform roles or use staff mutations. See [organization-management.md](organization-management.md) for the complete scope and remaining work.

## Invitation permissions

Only platform-admin can create/list/revoke organization invitations. Acceptance is available to the explicitly invited, enabled user with the matching verified email and issuer. Organization roles cannot become platform roles. See [invitations.md](invitations.md).

## Delegated organization access

An enabled, verified organization-admin member may grant/remove buyer and approver roles and manage those invitations only in their own organization. They have no staff workspace/API access and cannot change organization-admin or platform roles. The shared guard rechecks live membership while locking the organization. Removing their administrator role revokes their pending delegated invitations. See [delegated-administration.md](delegated-administration.md).
