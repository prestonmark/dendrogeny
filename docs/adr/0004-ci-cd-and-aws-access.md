# 0004. CI/CD and AWS access from GitHub

- Status: Accepted
- Date: 2026-12-20

## Context

The repository is public. GitHub Actions needs to deploy to AWS without stored keys, and nothing triggered from a fork may reach AWS. Two environments (dev and prod) are wanted without the overhead of several AWS accounts.

## Decision

- **CI** on every pull request: family-data guard, formatting, lint, type check, tests, build, Terraform format and validate, and a gitleaks secret scan. No AWS credentials.
- **Deploy** on merge to `main`: apply dev, run smoke tests, then wait for manual approval and apply prod with the same build artifacts. Deploy first runs CI on the merged commit, and applies nothing unless every check passes, however it was started (added 2026-12-30).
- **AWS access** through GitHub's OIDC provider. Each environment has a deploy role that only a job running in the matching GitHub environment of this repository can assume. The GitHub environments only allow the `main` branch, and prod requires approval.
- **One AWS account** for dev and prod, separated by resource names (`<project>-<env>-*`), Terraform state prefixes and roles.
- **Least privilege where AWS allows it:** deploy roles are limited to their environment's resource names for S3, DynamoDB, Lambda, logs, SSM, SNS and SQS. Any IAM role they create must carry the environment's permissions boundary, and they cannot remove or edit boundaries or change their own role. Event source mappings have generated IDs, so deploy roles manage only those that invoke their environment's own functions (ADR 0014).
- **Terraform plan output is not posted to pull requests**, because it can reveal account details in a public repository. The deploy workflow prints only Terraform's summary line, or the error if a step fails, and settings that identify the family or the account (domain, site name, state bucket, deploy role) are GitHub secrets so the public logs hide them (added 2026-12-25, #15).
- **Prod applies stop on deletions or replacements** unless the owner starts the workflow by hand with allow-destroy, because approval happens before the plan is made (added 2026-12-25, #15).
- **Actions are pinned to commit SHAs**, kept current by Dependabot.
- **Bootstrap** (state bucket, OIDC provider, deploy roles, budget) is applied once by hand from `infra/bootstrap`.

## Consequences

- Services that only use generated IDs (CloudFront, API Gateway, Cognito, SES, ACM, Route 53, CloudWatch) cannot be scoped by name, so the dev deploy role could change prod resources of those types. This is accepted for now; moving prod to its own account in an AWS Organization would remove it.
- New AWS services need a deliberate change to the bootstrap policies, applied by hand.
- **The account number is public, and that's accepted (#150, from the security review #128).** The uploads bucket's name includes it, for a globally unique name, and the bucket appears in the site's content security policy and in upload addresses. AWS doesn't treat account numbers as secret, the bucket takes only signed uploads, and what's in it expires after a day. The rule above still keeps account details out of the repository and the public logs. Renaming the bucket is possible later, since its contents are temporary.
