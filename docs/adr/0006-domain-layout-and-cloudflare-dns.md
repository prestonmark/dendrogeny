# 0006. Domain layout, with DNS at Cloudflare

- Status: Accepted
- Date: 2026-12-24

## Context

Both environments need public addresses for the site and for Cognito's sign-in pages, with certificates, email sending records and Google sign-in redirect addresses. Registering the domain through Route 53 repeatedly failed, so it was registered through Cloudflare Registrar instead. Cloudflare Registrar only allows Cloudflare's own name servers, so the domain's DNS can't be delegated to a Route 53 hosted zone as first planned.

## Decision

- **One domain for both environments.** Prod uses the domain itself and `auth.<domain>`; dev uses `dev.<domain>` and `auth.dev.<domain>`. Each environment gets its own ACM certificate covering its two names.
- **DNS stays at Cloudflare.** Terraform manages the records through the `cloudflare/cloudflare` provider; the zone itself is managed in Cloudflare's dashboard and only read by Terraform.
- **Records are "DNS only"** (`proxied = false`). Cloudflare's proxy would sit in front of CloudFront and Cognito, interfering with their certificates and caching.
- **One API token for both environments,** limited to DNS edit on this one zone. It is a GitHub environment secret in `dev` and `prod`, and kept in the macOS Keychain for local dev applies.
- **Each environment has its own SES identity** (`dev.<domain>` or `<domain>`) and **its own Google OAuth client**, so the environments share no AWS resource. The Google clients share one consent screen in one Google Cloud project.
- **Terraform leaves mail records on the domain itself alone.** Cloudflare Email Routing owns its MX and SPF records, for forwarding addresses such as the privacy contact. SES uses its own `mail.` subdomains.
- **The domain name isn't committed.** It comes from the `DOMAIN` repository variable (or a git-ignored `terraform.tfvars` locally), so the public repository doesn't link to the family site.

## Consequences

- Cloudflare DNS is free, so the $0.50 a month for a Route 53 hosted zone is saved, and `route53:*` in the deploy role policy is no longer needed.
- A second provider and a second credential to look after. A Cloudflare token can't be limited to a subdomain, so the dev token could change prod's records. This matches the account-wide AWS services accepted in ADR 0004.
- Cognito requires the parent of a custom sign-in domain to resolve, so each environment's site record must exist before its `auth.` domain is created.
- The domain can be transferred to Route 53 later (after ICANN's 60-day lock) if keeping everything in AWS becomes more valuable; the records would move to a hosted zone and the Cloudflare provider would be removed.
