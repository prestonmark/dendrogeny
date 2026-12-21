# 0003. Invitation-only sign-in with Cognito

- Status: Accepted
- Date: 2026-12-20

## Context

Relatives span ages and technical comfort, and passwords lead to support requests. The tree holds details of living people, so only invited people may see it.

## Decision

- Amazon Cognito, Essentials tier, with managed login on `auth.<domain>`. Its free tier covers 10,000 monthly users.
- Sign-in by emailed one-time code, passkey, or Google. No passwords.
- Self sign-up is off. An owner invites a relative by email: the API creates the Cognito user and a membership record with a role (owner, editor or viewer), then emails a link through SES.
- A pre-sign-up Lambda trigger rejects Google sign-ins whose verified email was not invited, and links the Google identity to the invited user so both methods share one user ID.
- The web app uses the authorization code flow with PKCE.
- The API checks tree membership and role on every request in one shared middleware, on top of API Gateway's token check.

## Consequences

- Linking Google to an existing Cognito user has known rough edges (the first linked sign-in can fail, and attribute mapping can reset email verification). The walking skeleton milestone proves this flow before anything depends on it.
- SES starts in sandbox mode, where email only reaches verified addresses; production access must be requested early.
- Passkeys are tied to the domain, so the final domain is needed before relatives register them.
