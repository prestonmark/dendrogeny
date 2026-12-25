# Roadmap

Each milestone ends with something working and is delivered as small pull requests.

## Scope of the first release

- GEDCOM import, and starting a tree from scratch by hand.
- Browsing: tree view, person pages and search. Basic editing for owners and editors.
- Invitation-only sign-in with an emailed code, a passkey or Google.
- One tree, with every record and permission tied to a tree ID so more trees can be added later.
- Signed-in relatives see everything in the tree. Nothing is visible without signing in.

**Not in the first release:** photo and document uploads, merging an import into existing data, duplicate detection, sign-up for new trees, change history, maps, DNA.

## Milestones

### 0. Foundation (done)

- [x] Workspace, TypeScript, linting, Vitest, `CLAUDE.md`, decision records
- [x] CI: family-data guard, format, lint, type check, tests, build, Terraform validate, secret scan
- [x] Family-data guard in `.gitignore` and CI
- [x] `infra/bootstrap`: state bucket, GitHub deploy roles, permissions boundaries, budget alerts
- [x] Public GitHub repository with protected `main`, issue forms and pull request template
- [x] Apply `infra/bootstrap` and create the `dev` and `prod` GitHub environments

### 1. Walking skeleton (done)

- [x] Deploy a signed-in "hello" page through CloudFront, Cognito, API Gateway, Lambda and DynamoDB.
- [x] Prove email code, passkey and Google sign-in for an invited user, and rejection of an uninvited one.
- [x] Deploy workflow: merging to `main` deploys dev and runs smoke tests; prod waits for approval and gets the same build.
- [x] Public home and privacy pages, so the Google consent screen can be published.

### 2. Family data core

- `packages/domain` and `packages/gedcom`, test-first.
- Cover half-siblings, remarriage, adoption, cousins marrying, partial dates, older text encodings and malformed files.

### 3. API and import

- Endpoints for the tree graph, people, families, sources, members and imports.
- Background GEDCOM import into an empty tree, with counts and warnings; owner-only "clear tree".
- GEDCOM export, which doubles as a long-term backup.

### 4. Browsing and editing

- Tree view centred on one person, with ancestors above and descendants below.
- Person pages, instant search and a relationship finder.
- Forms to add people and relationships, so starting from scratch feels natural.
- Phone-first layout and keyboard access.

### 5. Launch to relatives

- Invitation and member management, error alarms, a tested restore from backup.
- Security review, then invite a few relatives before everyone else.

**Likely next:** photos and documents, then change history and suggested edits from relatives.
