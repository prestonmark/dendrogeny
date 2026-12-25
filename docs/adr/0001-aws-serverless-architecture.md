# 0001. Serverless AWS architecture

- Status: Accepted
- Date: 2026-12-20

## Context

The site serves a few dozen relatives with occasional visits. Hosting must cost as little as possible, ideally within AWS free tiers, while still being a realistic SaaS-style system to learn from.

## Decision

- **Web:** a React single-page app, served from a private S3 bucket through CloudFront.
- **API:** API Gateway **HTTP API** (not the "REST API" product), with its built-in JWT authorizer, in front of one Node.js 24 Lambda function using Hono. Background work (GEDCOM import) and Cognito triggers are separate functions.
- **Same address:** CloudFront serves the web app at `/` and forwards `/api/*` to API Gateway, so there is no cross-origin setup.
- **Region:** us-east-1, where CloudFront certificates must live anyway. (Changed to us-east-2, with certificates still in us-east-1, by [ADR 0007](0007-region-us-east-2.md).)
- **Not used:** VPCs, NAT gateways, WAF and Secrets Manager. Each has a fixed monthly cost that this project doesn't need. Configuration lives in SSM Parameter Store.
- **Cost guard:** AWS Budgets alerts at $5 and $10 a month.

## Consequences

- Expected cost is about $1–3 a month plus the domain, with no fixed monthly charge. (This first counted a $0.50 Route 53 hosted zone; DNS moved to Cloudflare in ADR 0006.)
- One Lambda for the API means fewer cold starts, and the same Hono app runs as a local server for development and end-to-end tests.
- The API Gateway default endpoint stays reachable directly, but every route requires a valid token.
