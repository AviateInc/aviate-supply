# Organization invitations

## Local workflow

Open Admin > Organizations, choose an organization, and use Invite a member. Platform administrators can invite a buyer, approver or organization administrator. Copy the private link while it is displayed and share it with the recipient through your chosen channel. No email is sent by this feature. Links use the configured APP_ORIGIN; a localhost link works only on that computer until an accessible deployment origin is configured.

The recipient opens the link, signs in with the intended verified email through Keycloak/Microsoft Authenticator, reviews the organization and role, and explicitly accepts. A new recipient still needs an Aviate Supply identity account: public registration and automatic Keycloak account provisioning are not enabled. Inviting an email does not create an account or grant membership before acceptance.

Recent invitations show Pending, Accepted, Revoked or Expired, with a seven-day expiration. Pending links can be revoked. The latest 25 invitation events record the actor and timestamp. Accepted membership can be removed through existing role management; revoking an invitation does not remove an accepted membership.

## Security boundaries

Platform administrators can create, list and revoke organization invitations. Delegated organization administrators can manage buyer/approver invitations only within their own live membership scope; organization-administrator invitations remain platform-only. Support has no invitation privileges unless separately assigned organization-administrator membership, and cannot use staff mutation APIs. See [delegated-administration.md](delegated-administration.md). All APIs verify the request origin, bound the body size and reject unapproved roles. Email and identity issuer are bound at creation; acceptance checks the actual enabled, verified database user. A different user or issuer cannot redeem the link.

The link contains a random 256-bit token in its URL fragment, which is not sent in normal HTTP request URLs. Only its SHA256 hash is stored in PostgreSQL. The browser removes the fragment and exchanges it for a one-hour HttpOnly, SameSite=Lax pending-invitation cookie scoped to /api/invitations (Secure on HTTPS). This preserves the invitation across sign-in without storing the token in localStorage/sessionStorage or placing it in an OIDC return URL. The /invite page requests no-referrer and no indexing. Membership changes require an authenticated, explicit POST; opening a link alone does not accept it.

Acceptance and revocation lock the organization and invitation rows and commit membership, invitation state and audit events together. Invalid, expired and revoked tokens do not grant access. A successful token cannot be used to grant membership again after the membership is removed. Repeating acceptance by the same recipient acknowledges the prior acceptance; it does not duplicate audit events.

Links are displayed only at creation and cannot be recovered from the database. If a response/link is lost, revoke the pending invitation and create another. Duplicate pending invitations for the same organization/email/role are rejected. Treat links as private even though matching verified identity is also required.

## Verification and remaining work

PostgreSQL tests cover hashed storage, role/issuer/email isolation, disabled/unverified users, expiry, revocation, repeat acceptance, role-escalation rejection and audit rollback. The real-provider test checks the private cookie handoff through password + MFA sign-in, accepted membership and revoked-link rejection using synthetic fixtures only.

SMTP delivery, invite-triggered identity registration, notifications, complete pagination, retention/cleanup, human and visual/mobile acceptance and production deployment remain open. No supplier access is required for this local workflow.
