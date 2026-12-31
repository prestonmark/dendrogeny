# Architecture decision records

Short records of significant decisions: the context, what was decided, and the consequences. Add a new numbered file rather than rewriting an old one; mark a replaced record as superseded.

| ADR                                                      | Decision                                              | Status   |
| -------------------------------------------------------- | ----------------------------------------------------- | -------- |
| [0001](0001-aws-serverless-architecture.md)              | Serverless AWS architecture                           | Accepted |
| [0002](0002-dynamodb-and-whole-tree-loading.md)          | DynamoDB, with the whole tree loaded into the browser | Accepted |
| [0003](0003-invite-only-sign-in-with-cognito.md)         | Invitation-only sign-in with Cognito                  | Accepted |
| [0004](0004-ci-cd-and-aws-access.md)                     | CI/CD and AWS access from GitHub                      | Accepted |
| [0005](0005-family-data-stays-out-of-the-repository.md)  | Family data stays out of the repository               | Accepted |
| [0006](0006-domain-layout-and-cloudflare-dns.md)         | Domain layout, with DNS at Cloudflare                 | Accepted |
| [0007](0007-region-us-east-2.md)                         | Region us-east-2, with certificates in us-east-1      | Accepted |
| [0008](0008-family-data-model.md)                        | Family data model                                     | Accepted |
| [0009](0009-family-data-api.md)                          | Family data API                                       | Accepted |
| [0010](0010-web-app-structure.md)                        | Web app structure                                     | Accepted |
| [0011](0011-creating-and-deleting-trees.md)              | Creating and deleting trees                           | Accepted |
| [0012](0012-members-invitations-and-the-system-admin.md) | Members, invitations and the system admin             | Accepted |
| [0013](0013-tree-views.md)                               | Tree views                                            | Accepted |
| [0014](0014-data-management.md)                          | Data management                                       | Accepted |
| [0015](0015-photos-and-documents.md)                     | Photos and documents                                  | Accepted |

## Template

```markdown
# NNNN. Title

- Status: Proposed | Accepted | Superseded by NNNN
- Date: YYYY-MM-DD

## Context

## Decision

## Consequences
```
