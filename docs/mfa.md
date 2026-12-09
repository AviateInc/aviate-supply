# Microsoft Authenticator MFA

## Local policy

All human users in the aviate-supply realm, including staff and organization administrators, must use a password and a time-based one-time code. Microsoft Authenticator is the recommended app. Other TOTP-compatible apps also work; this integration cannot restrict which app generates the code. Microsoft push approvals/number matching require a separately scoped Microsoft Entra integration.

The required browser flow has password and OTP executions and no cookie-only shortcut. Users without an OTP credential must enroll before a callback can create an Aviate session. Existing configured users must supply a code at sign-in. The policy uses SHA1, six digits, a 30-second period, a one-step clock window and single-use codes. The master bootstrap administrator belongs to a separate realm and is not changed by this policy.

## Enroll your phone

1. Open Aviate Supply and sign in with your account password.
2. On the branded setup page, open Microsoft Authenticator on your phone. Tap +, choose Other account, and scan the displayed QR code.
3. Enter the six-digit code and give the device a recognizable name. Keep the QR code/manual key private.
4. On later sign-ins, enter the current code from that account in Authenticator. Let it refresh if a code was already used.

Manage devices through Your account > Manage security settings. Enroll a replacement device before removing the old one when possible. The application does not receive or store real users' OTP secrets or codes. Keycloak owns the OTP credential.

## Existing and fresh local realms

Fresh realm imports contain the required flow and retain built-in required actions. For an existing local realm, run:

```powershell
npm run auth:mfa:apply
npm run auth:mfa:check
```

The apply command uses ignored local bootstrap credentials, validates the dedicated flow, binds it only in the local aviate-supply realm, and signs out existing realm/application sessions. Reapplying also signs users out. It does not erase users, passwords, memberships or registered OTP credentials. It refuses nonlocal issuers/databases and conflicting flow definitions. Realm JSON changes alone do not update an existing realm. Production rollout needs separate environment configuration, reviewed recovery ownership and acceptance.

## Lost device and recovery

Self-service recovery codes and Microsoft push recovery are not enabled in this increment. A lost device requires an authorized Keycloak operator to verify the person's identity through an agreed independent procedure. Record the request and operator action; do not accept email possession alone as sufficient proof for privileged staff.

After verification, revoke the user's Keycloak sessions (confirm back-channel revocation of Aviate sessions), remove only the lost OTP credential, and assign Configure OTP. The required browser flow then forces enrollment at the next sign-in before creating an Aviate session. Do not switch OTP to optional, disable the realm flow, or share a setup key to recover an account. Keep a separately controlled administrator recovery path; test and approve the human procedure before production. Existing Keycloak event/admin-event recording remains enabled without payload details.

SMTP/password-reset delivery, self-service recovery-code enrollment, audit review, human identity-verification procedure and physical-phone acceptance remain separate work.

## Verification

The real-provider test uses a disposable account and a test-only code generator, checks enrollment with an invalid/valid code, rejects password-only sign-in and incorrect/expired codes, then verifies buyer/staff access and logout. Temporary identity credentials/seeds remain in process memory and are removed with the fixture. Code generation is checked against RFC 6238 vectors; it is not part of production authentication.

Run npm run test:keycloak after the local stack is ready. A fresh-realm import was verified locally using a disposable realm, then removed. Scanning a QR code on the owner's actual Microsoft Authenticator device and visual/mobile acceptance remain manual checks.

## References

- [Microsoft Authenticator account setup](https://support.microsoft.com/en-us/authenticator/how-to-add-your-accounts-to-microsoft-authenticator)
- [Keycloak authentication administration](https://www.keycloak.org/docs/latest/server_admin/index.html)
