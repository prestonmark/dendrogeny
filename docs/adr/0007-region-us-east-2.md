# 0007. Region us-east-2, with certificates in us-east-1

- Status: Accepted
- Date: 2026-12-25

## Context

ADR 0001 chose us-east-1. The first AWS account could not create CloudFront distributions until AWS Support verified it, and Support didn't respond. The project moved to a new account created through AWS's simplified sign-up. That account is a member of an organization whose service control policy allows regional services only in the region chosen at sign-up, us-east-2. Opening other regions means converting the account to a full ("advanced") account.

Global services are unaffected, and the policy still allows ACM in us-east-1. CloudFront and Cognito custom domains only accept certificates from us-east-1.

## Decision

- Regional resources live in **us-east-2**: the Terraform state bucket, S3, DynamoDB, Lambda, API Gateway, Cognito, SES, SSM and logs.
- **ACM certificates stay in us-east-1.** Each environment stack has a second AWS provider, `aws.us_east_1`, which the environment module passes only to the certificate module.
- CloudFront, IAM and Budgets are global and need no region.

## Consequences

- One extra provider configuration per stack, used only for certificates. New modules use the default provider unless they need a certificate.
- SES production access is requested in us-east-2. Cognito sends email through SES in the same region.
- The deploy role policies in `infra/bootstrap` scope regional ARNs to `aws_region`, so they now point at us-east-2. ACM is granted account-wide, so certificates in us-east-1 still work.
- Latency for visitors is unchanged: CloudFront serves the site from edge locations.
- If the account is later converted to allow more regions, nothing needs to move.
