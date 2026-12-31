# Dendrogeny

A private, invitation-only family tree website, inspired by [Gramps Web](https://www.grampsweb.org/) and built on AWS serverless services to keep hosting costs to a few dollars a month.

It is also a learning project for building, testing and deploying a small SaaS-style product with AI assistance.

**Status:** early development. See the [roadmap](docs/roadmap.md).

## What it will do

- Import a GEDCOM file, or start a tree from scratch.
- Browse the tree, people's life events and sources on a phone or computer.
- Let invited relatives sign in with an emailed code, a passkey or Google.
- Give new relatives a short getting-started guide, linked from their invitation.
- Export the tree back to GEDCOM at any time.

## How it is built

| Part           | Technology                                                         |
| -------------- | ------------------------------------------------------------------ |
| Web app        | React, TypeScript, Vite, Tailwind CSS                              |
| API            | Hono on AWS Lambda (Node.js 24), behind API Gateway HTTP API       |
| Data           | DynamoDB, with S3 for files                                        |
| Sign-in        | Amazon Cognito                                                     |
| Hosting        | CloudFront and S3                                                  |
| Infrastructure | Terraform                                                          |
| CI/CD          | GitHub Actions, deploying to AWS with short-lived OIDC credentials |

The reasoning behind each choice is in [docs/adr](docs/adr/).

## Repository layout

```
apps/web            Web app
apps/api            API and background Lambda functions
packages/domain     Family tree data shapes and rules, shared by web and API
packages/gedcom     GEDCOM reading and writing
infra/bootstrap     One-time AWS setup: state bucket, deploy roles, budget alerts
docs/               Roadmap and architecture decision records
scripts/            Repository checks
```

## Getting started

You need Node.js 24 and pnpm. On Node.js 24, `corepack enable` installs the pnpm version pinned in `package.json`.

```sh
pnpm install
pnpm check        # everything CI runs: family-data guard, format, lint, types, tests, build
pnpm test:watch   # tests in watch mode
pnpm --filter @dendrogeny/web dev   # web app on http://localhost:5173
```

### The API on your machine

The API's integration tests and local server use [DynamoDB Local](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/DynamoDBLocal.html) in Docker. Any Docker runtime works; on a Mac, `brew install colima docker docker-compose` then `colima start` is one free option.

```sh
pnpm dynamodb:start     # DynamoDB Local on 127.0.0.1:8000, in memory
pnpm test:integration   # API tests against it; CI runs them too
pnpm api:local          # the API on http://127.0.0.1:3001, with a sample tree
pnpm test:e2e           # Playwright against the web app's e2e build and the local API
pnpm dynamodb:stop
```

The local server signs callers in with an `x-test-user` header instead of a token, as `local-owner`, `local-editor` or `local-viewer`, or as the site admin `local-admin` with `x-test-groups: admins` as well. It refuses any DynamoDB endpoint that isn't on this machine, and the build refuses a Lambda bundle that contains it. It also stands in for the transfers bucket at `/local-transfers/`, so imports and exports work locally: upload and download links are signed as for S3 but name the local server, which checks them and runs the import when a file arrives. It does the same for the media bucket at `/local-media/`, for photos and documents, which it keeps in memory until it stops.

With `pnpm api:local` running, `pnpm --filter @dendrogeny/web dev` passes `/api` on to it. The end-to-end tests need Playwright's browser once: `pnpm --filter @dendrogeny/web exec playwright install chromium`. They build the web app in Vite's `e2e` mode, which signs in as a user the test names instead of through Cognito; the production build fails if it contains that code.

`pnpm photos:try` serves that build to your own network, for trying photos on a real phone: open `/photo-check.html` at the address it prints. It shows what the phone gave and what would be uploaded, and nothing leaves the phone.

Terraform 1.11 or later is needed for the infrastructure. Setting up AWS is described in [infra/bootstrap/README.md](infra/bootstrap/README.md).

Until the invitation screens exist, add people to a tree with your own AWS credentials:

```sh
pnpm invite --env dev --email <address> --role <owner|editor|viewer> [--tree <id>] [--name <tree name>]
```

The first run in an environment needs `--name` and `--role owner`, and creates the tree. Running it again for the same person changes nothing. For prod it asks you to type `prod` first.

To make someone with an account the site admin, or with `--remove` to stop them being one (ADR 0012):

```sh
pnpm admin --env dev --email <address> [--remove]
```

It prints user IDs only, and for prod asks you to type `prod` first. A removed admin keeps admin access in a sign-in already open until its access token expires, within an hour.

To check that the table can be restored from point-in-time recovery, comparing counts with the live table and then deleting the copy:

```sh
pnpm restore-test --env dev [--time <ISO time>] [--keep]
```

It prints counts only. [docs/runbooks/restore.md](docs/runbooks/restore.md) explains it, and how to restore for real, including putting photos and documents back with `pnpm restore-files`.

## Family data stays out of this repository

This repository is public. Real family tree files must never be committed, because they hold personal details of living people. Git ignores GEDCOM and Gramps files, and CI fails if one is committed anyway. The only exception is made-up test data in a `fixtures/synthetic/` folder.

To check a real GEDCOM file kept outside the repository, run:

```sh
pnpm gedcom-report <path to .ged file>
```

It prints the GEDCOM version, encoding and exporting program, counts of records and tags, extension tags and any problems with their line numbers. Then it imports the file in memory and prints the import report: what was imported, what was kept as raw GEDCOM, restricted records, and warnings with their line numbers. It shows nothing about the people in the file, so the output can go into an issue. The file is only read; nothing is saved.

To see how a file comes out of Dendrogeny, import it and write it back as GEDCOM 5.5.1:

```sh
pnpm gedcom-convert <input .ged file> <output .ged file>
```

Open the output in another genealogy program to compare it with the original. The command prints counts only, never replaces an existing file, and keeps nothing else. Write the output outside the repository when the input is real family data.
