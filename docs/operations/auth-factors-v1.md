# Authentication factors V1 (isolated candidate)

This document describes an additive engineering candidate, not production activation or a certification claim. Existing users, roster identities, roles, access levels, and MCP authorizations remain authoritative.

## Dependencies / evidence

- `otplib` 13.6.0 (MIT), standard RFC 6238, time-step verification with bounded tolerance and atomic replay protection. [Library](https://otplib.yeojz.dev/) and [RFC 6238](https://www.rfc-editor.org/rfc/rfc6238).
- `openid-client` 6.9.1 (MIT), OAuth 2 authorization code / OIDC identity verification with PKCE where supported, nonce, browser-bound one-time state, exact issuer, unique stable subject. [Official library](https://github.com/panva/openid-client), [RFC 9700](https://www.rfc-editor.org/rfc/rfc9700). GitHub is OAuth, not OIDC; obtain only stable numeric user ID from its authenticated official API. Apple uses form_post and signed ID-token validation followed by a same-origin explicit POST. Microsoft supports an explicitly configured tenant, not unrestricted cross-tenant discovery.
- [Cloudflare Turnstile server validation](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/): require success, exact action and hostname; failures are closed. Tokens remain server-validated, not trusted from frontend.
- [NIST SP 800-63B-4](https://pages.nist.gov/800-63-4/sp800-63b/authenticators/): email is not an approved out-of-band authenticator and TOTP is not phishing resistant. A convenience email login is low assurance, never a higher-strength substitute. This work does not claim AAL certification.
- [Cloudflare Email Service](https://developers.cloudflare.com/email-service/) Workers Free restricts sends to verified account destination addresses. Existing recruitment mail is not permission or proof for arbitrary user OTP delivery. An independently approved sender, service and recipient policy are required.

## Deployment configuration

All enabled flags require a reviewed deployment; absent settings do not enable an endpoint. Do not put secret values in source, committed environment files, browser responses or logs. Use production platform secrets only after approval.

| Name                                                      | Required value / purpose                                                                                                  |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| AUTH_UNIFIED_ENABLED                                      | Central capability; false when not formally activated                                                                     |
| AUTH_FACTORS_KEY                                          | Dedicated 32-byte random secret, 64 lowercase hex; encrypted TOTP and PKCE state, keyed OTP and recovery-code digests     |
| AUTH_TOTP_ENABLED                                         | true only when new TOTP enrollment is approved and key is present                                                         |
| AUTH_RECOVERY_REBIND_ENABLED                              | true only for approved ordinary-user password + recovery-code restricted rebind flow; independent of new enrollment       |
| AUTH_PASSWORD_KDF_APPROVED                                | true only after verified production runtime KDF capacity/approval; email password reset is separately disabled by default |
| AUTH_PASSWORD_BLOCKLIST_APPROVED                          | true only after reviewed, licensed, local full-value password blocklist is ready                                          |
| AUTH_PASSWORD_BLOCKLIST_VERSION                           | reviewed offline corpus version                                                                                           |
| AUTH_PASSWORD_BLOCKLIST_SHA256                            | approved offline source SHA-256 pin                                                                                       |
| AUTH_EMAIL_OTP_ENABLED                                    | true when auth-specific verified email provider is ready                                                                  |
| AUTH_EMAIL_DELIVERY_APPROVED                              | true only for reviewed authentication-mail sender/recipient scope and actual verified delivery capability                 |
| AUTH_EMAIL_ACCOUNT_ID                                     | Cloudflare account ID, used by the auth email provider only                                                               |
| AUTH_EMAIL_TOKEN                                          | Dedicated restricted sender token; never reuse recruitment-specific permissions implicitly                                |
| AUTH_EMAIL_FROM                                           | Auth-specific verified sender                                                                                             |
| AUTH_TURNSTILE_SECRET                                     | Server-only Turnstile secret                                                                                              |
| AUTH_TURNSTILE_HOSTNAMES                                  | Exact approved frontend hostnames; production primary host, no localhost or preview                                       |
| AUTH_SOCIAL_{APPLE,GOOGLE,MICROSOFT,GITHUB}_ENABLED       | Individual activation following real provider configuration and review                                                    |
| AUTH_SOCIAL_{APPLE,GOOGLE,MICROSOFT,GITHUB}_CLIENT_ID     | Approved provider app identifier                                                                                          |
| AUTH_SOCIAL_{APPLE,GOOGLE,MICROSOFT,GITHUB}_CLIENT_SECRET | Provider secret; Apple developer-signed client secret must be rotated before expiry                                       |
| AUTH_SOCIAL_MICROSOFT_TENANT_ID                           | Explicit permitted tenant UUID                                                                                            |

Authentication email sends use the actual Cloudflare runtime context `waitUntil`, returning a generic response before delivery. Without context, no mail is sent. Use action `auth_email_send` for the Turnstile widget. Register/reset/sign-in anomaly CAPTCHA coverage remains a centralized router integration requirement. No real external sign-ins or email sends were performed in testing.

## Migration and protection

Apply the central auth migration and passkey migration before `migration-auth-factors.sql`, `migration-auth-email.sql`, `migration-auth-social.sql`. All are additive. No roster, recruitment address or OAuth email claim is backfilled as a verified login email. Do not roll back by dropping factor tables or disabling the central policy after enrollment. TOTP enrollment sets the persistent policy migration marker, preventing legacy fallback after active enrollment; emergency recovery uses reviewed separate processes.

- TOTP setup returns the QR-compatible URI and manual secret only for a recent authenticated enrollment or a restricted recovery proof, never as ordinary account read data. Stored TOTP secret is encrypted with user-bound AEAD.
- Stopping new TOTP enrollment (AUTH_TOTP_ENABLED=false) preserves existing TOTP verification and the independently approved ordinary-user recovery flow while AUTH_UNIFIED_ENABLED and the required factor key remain in place. Once high-strength credentials exist, do not turn off the global authentication route or remove its required keys: a global emergency stop fails closed and may lock existing users out, so restoration requires a controlled forward recovery, not lower-strength sign-in.
- Recovery codes are random, keyed-digest stored, single-use. Ordinary-user self-recovery requires password-verified pending authentication plus a code, then uses a browser-bound restricted proof for new TOTP validation and atomic credential/recovery-code replacement. Existing sessions become invalid via epoch increment. No full session is issued during recovery. Committee-level self-recovery using this flow remains prohibited.
- Email confirmation and change require a recent interactive session. Old and new addresses use distinct one-time proofs; the old address is checked in the final update. Anonymous reset requires both explicit KDF approval and a complete, reviewed offline blocklist at start, OTP verification and final reset. The prospective password is checked locally against the entire blocked value before consuming the reset proof, with no network disclosure. It works only for an ordinary account with a currently verified email and no active TOTP, passkey or social credential. Final mutation checks policy again, increments epoch, never issues a session. Higher-strength account recovery is intentionally denied rather than downgraded.
- Third-party links require an existing recent interactive session and browser-bound verified identity plus explicit same-origin confirmation. No new accounts or automatic email matching. Revoked provider subject cannot be reassigned to another user automatically. Provider token material is not kept. Cookie/transactions are short-lived, and callback confirmation is one-time; never link based solely on client-supplied identity fields.
- Central policy owns real session issuance, trusted devices, security summary/readiness, CSRF, staff policy, security activity and retention. Ensure expired transactions/challenges and invalidated credentials are subject to documented cleanup prior to production.

## Verification

`node --test tests/api-auth-factors.test.mjs tests/api-auth-factors-integration.test.mjs` in the integrated candidate. Tests use synthetic accounts, memory D1, fixture-only keys, real library validation, mocked provider network responses, and no production secret or outbound messages. The Apple/Google/Microsoft simulated providers use signed fixture ID tokens/JWKs. Provider registration, external credential verification, arbitrary actual email delivery, physical authenticators and actual Turnstile browser challenges require separate approved live tests and remain unverified.
