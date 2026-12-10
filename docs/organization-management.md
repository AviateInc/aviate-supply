# Organization administration

## Available locally

Platform administrators can open /admin/organizations, create a customer or procurement-buyer organization, and assign its initial organization administrator. Select an organization to grant or remove buyer, approver and organization-admin memberships and review its latest 25 audit events. The member view shows the first 100 users with an explicit limit notice.

Use an email belonging to an existing Aviate Supply user who has completed sign-in at least once. For a new organization, your own signed-in administrator email can be the initial organization administrator. Granting a role requires an enabled, verified user in the same identity issuer as the acting administrator; ambiguous email matches are rejected. Removing roles also permits disabled accounts. This does not create Keycloak accounts, send invitations, or assign platform staff roles.

Support staff keep their read-only organization directory. Buyers and organization administrators cannot use the staff mutation API. Organization administrators can manage buyer/approver roles and invitations in their own organization through the account page; administrator-role changes remain platform-only.

## Permissions and consistency

Each POST to /api/admin/organizations independently loads the server session, verifies the exact request origin, validates a bounded JSON body, and requires organizations:manage (platform-admin only). The database transaction rechecks the acting account's enabled/verified state.

Creation atomically stores the organization, initial membership and audit event. A stable organization request ID prevents duplicate creation on a retried submission. Repeated grants/removals are no-ops and do not append misleading duplicate audit events. Membership changes lock the organization row so last-administrator checks and writes are serialized. The last active, verified organization administrator cannot be removed; assign another first. No existing organization is modified automatically.

Every successful change appends actor, organization, target user, action, business role and timestamp in the same transaction. Audit-write failure rolls the business change back. Display names are resolved from current user records; immutable identity references are retained. The application exposes no audit-edit/delete action. Retention, database operator permissions and privileged audit review remain production work.

## Verification and remaining work

Database tests cover permission denial, issuer separation, transaction rollback, role escalation rejection, request replay, last-administrator protection and audit contents. The real-Keycloak test exercises these HTTP workflows with a disposable MFA-authenticated platform administrator and organization, checks read-only support denial and foreign-origin rejection, then removes only its own fixtures.

Email delivery and automatic identity provisioning, search/full member pagination, departments, budgets, purchasing approval workflows, and production/mobile/keyboard acceptance remain separate roadmap work.

## Invitation extension

Private invitation creation, acceptance, expiry, revocation and audit activity are available to platform administrators. Share links manually while email delivery is pending; see [invitations.md](invitations.md). Existing direct role assignment still requires a user who has signed in at least once.

## Delegated administration extension

Organization administrators now manage only buyer/approver access within their own live database membership scope. Staff routes and administrator grants remain restricted to platform administrators. See [delegated-administration.md](delegated-administration.md) for scope and offboarding behavior.
