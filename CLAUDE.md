# Dendrogeny: notes for AI assistants

Invitation-only family tree web app on AWS serverless. Public repository. Read [docs/roadmap.md](docs/roadmap.md) for scope and progress, and [docs/adr](docs/adr/) before changing architecture.

## Commands

- `pnpm check` runs everything CI runs. Run it before saying work is done.
- `pnpm test` runs all Vitest projects. One project: `pnpm vitest run --project gedcom`.
- `pnpm typecheck`, `pnpm lint`, `pnpm format`.
- `pnpm test:integration` runs `*.integration.test.ts` against DynamoDB Local (`pnpm dynamodb:start`, needs Docker); `pnpm test` skips them. Use `createTestTable`, `seedWorld`, `callAs` and `accessCases` from `apps/api/src/testing` to test every route as each kind of caller. The test table and buckets refuse what a function's role in `infra/modules` doesn't allow; use `table.asRole('clear')` and `table.s3AsRole(client, 'import')` when a test runs a background job itself.
- `pnpm test:e2e` runs Playwright (`apps/web/e2e`) against the web app's `e2e` build and the local API on DynamoDB Local. Each Milestone 4 page adds its scenarios there, checked with `expectAccessible`.
- `pnpm photos:try` serves a page to real phones for trying how photos are prepared (`apps/web/src/testing/photo-check.ts`); only the `e2e` build has it.
- `pnpm api:local` serves the API locally with a test sign-in (`x-test-user` header). Code under `apps/api/src/local` and `apps/api/src/testing` must never be imported by a Lambda entry point; the build checks.
- `pnpm build` bundles Lambda functions to `apps/api/dist/<function>/index.mjs` and the web app to `apps/web/dist`.
- Terraform: `terraform fmt -recursive infra`, and `terraform -chdir=<stack> init -backend=false && terraform -chdir=<stack> validate`.

## Conventions

- TypeScript everywhere, strict. Relative imports include the `.ts` extension. Node.js 24 runs `.ts` scripts directly.
- Workspace packages export their TypeScript source (`"exports": "./src/index.ts"`); bundlers compile them.
- `packages/domain` and `packages/gedcom` are pure logic with no AWS SDK or I/O. Keep it that way so they stay easy to test.
- Validate data at boundaries with Zod schemas from `packages/domain`.
- Tests sit next to code as `*.test.ts`. Write tests first for domain, GEDCOM and permission code, and agree them before implementing.
- Prettier formatting: no semicolons, single quotes, 100 columns.
- AWS resources are named `<project>-<env>-<name>`. Application IAM roles must use the environment's permissions boundary (see `infra/bootstrap`).
- Record significant decisions as a new ADR in `docs/adr`.
- `main` is protected: work on a branch and open a pull request using the template; CI must pass. Issues use the forms in `.github/ISSUE_TEMPLATE`.

## Rules

- **Never commit real family data.** GEDCOM and Gramps files are allowed only as made-up data under `fixtures/synthetic/`. Synthetic data must not use real people's names or details.
- **Never log personal data**: no names, emails, dates, notes or request bodies. Log IDs, counts and error types.
- **Every API route checks tree membership and role** through the shared middleware. Test each role and access to another tree's data.
- **Don't apply Terraform to prod or touch prod data** from an AI session. Prod changes go through the GitHub deploy workflow.
- Don't commit secrets, `*.tfvars`, `backend.hcl` or Terraform state.
- Keep hosting cost minimal: no VPCs, NAT gateways, WAF, Secrets Manager or provisioned capacity without an ADR.
