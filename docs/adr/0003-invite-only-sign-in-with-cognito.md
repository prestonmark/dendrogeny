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
- The API accepts only access tokens (added 2026-12-25, #12). API Gateway's audience check also lets Cognito ID tokens through, so the middleware rejects any token whose `token_use` isn't `access`. Access tokens carry the user ID (`sub`) but no email or name, so the API never receives personal details from the token; the web app reads them from its own ID token.

## Consequences

- Linking Google to an existing Cognito user has known rough edges (the first linked sign-in can fail, and attribute mapping can reset email verification). The walking skeleton milestone proved this flow before anything depends on it (#16): in dev and prod the first linked sign-in succeeded, email verification was kept, and Google and the emailed code gave the same user ID.
- If the API ever needs the caller's email, it must look it up (or add it to the access token with a pre-token-generation trigger) rather than accept ID tokens.
- SES starts in sandbox mode, where email only reaches verified addresses; production access must be requested early.
- Passkeys are tied to the domain, so the final domain is needed before relatives register them.
- **Self-service Cognito calls are possible, and accepted (#149, from the security review #128).** The app client allows `USER_AUTH`, so a signed-in user can also sign in through Cognito's API directly and get a token that changes their own attributes or deletes their own Cognito user. A changed email must be verified before it takes effect; the API uses only the user ID and groups from a token, and groups can't be changed this way; and someone who deletes themselves like this leaves their memberships, which an owner or the admin can remove. Narrowing the client's writable attributes would get in the way of Google sign-in's attribute mapping.

## Learned in the walking skeleton (2026-12-25, #16)

Sign-in was checked by hand on a phone and a computer, in dev and prod: emailed code, passkey and Google for an invited user; uninvited email addresses and Google accounts turned away; and signing out.

- Until member management arrives (Milestone 5, ADR 0012), the `pnpm invite` script stands in for the API. It creates the Cognito user with `email_verified` set, no password and no Cognito invitation message, which leaves the user confirmed and ready to sign in with a code.
- Cognito never offers a passkey to users created this way, so the web app links to managed login's "add a passkey" page. Passkeys are registered against the sign-in domain (`auth.<domain>`), so each environment needs its own.
- Cognito requires the password factor to stay among the allowed sign-in factors, even though no user has a password.
- For an address that wasn't invited, managed login behaves as if it sent a code, so it doesn't reveal who is a member.
- When the pre-sign-up trigger turns away a Google account, Cognito redirects to the app's callback with `error` and `error_description`; the app maps these to the shared messages in `packages/domain`.
- Google only lets accounts outside its test-user list sign in once the consent screen is published, which needs a public home page and privacy policy (#17).

## Updated for Milestone 5 (2026-12-27)

ADR 0012 moves invitations into the API as planned here: the API creates the Cognito user and the membership, and sends its own email through SES. It adds a site-wide admin role, a Cognito group that only a script can grant, which never opens a tree's family data. Removing someone from their last tree, or someone deleting their own account, deletes their Cognito user.

## Sign-in page branding (2026-12-30, #180)

Managed login's branding (`aws_cognito_managed_login_branding` in `infra/modules/auth`) now gives the sign-in pages the app's look, from `infra/modules/auth/branding/`: a settings file and the oak as the form logo and favicon.

- **What branding can change:** colours for every part in light and dark mode, following the device as the app does; logos, favicons and background pictures; corner rounding; where the form sits; and whether the header, footer, Cognito's pictures and the language selector show. Colours are `RRGGBBAA`, so the app's half-tones, such as the main button's hover at 90%, carry over.
- **What it can't change:** fonts, so Cognito's own font stays; the wording on the pages; links, so the pages can't point to Help or Privacy; and the address, which stays `auth.<domain>`. Anything more would mean a self-built sign-in page, which this ADR rules out.
- **Kept in step by a test.** `branding.test.ts` fails on any colour outside the app's palette for its mode, so a change to `apps/web/src/index.css` or a leftover Cognito colour is caught. It also checks that the logo and favicons are the app's oak drawings. Cognito's email and passkey pictures are switched off, since they're drawn in its own blue.
- The settings started from Cognito's full defaults, read from dev, so every setting is written out rather than left to Cognito.
- **Changing a picture replaces the style.** The AWS provider can't update assets in place, so Terraform deletes the style and creates it again, and the sign-in pages are unstyled for a moment. Prod's deploy refuses replacements, so a change to a picture needs the deploy started by hand with **allow-destroy**. Colour changes update in place. Corner sizes are whole numbers, as Cognito stores them; `22.0` would show as a change in every plan.
