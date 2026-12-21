# 0005. Family data stays out of the repository

- Status: Accepted
- Date: 2026-12-20

## Context

The repository is public, and a family tree file contains names, dates and places of living people, including children. Once pushed, data is effectively impossible to withdraw.

## Decision

- Git ignores GEDCOM (`.ged`, `.gedcom`, `.gdz`) and Gramps (`.gramps`, `.gpkg`) files.
- `scripts/check-family-data.ts` runs in CI and fails if such a file is tracked, even if it was added with `git add -f`.
- The only exception is made-up GEDCOM test data in a `fixtures/synthetic/` folder. Synthetic data must not be derived from real people.
- Problems found in a real file are reproduced as synthetic test cases.
- Logs never contain personal data.

## Consequences

- Real-data testing happens locally, with files kept outside the repository, or in the deployed app.
- The check is by file extension, so it cannot catch personal data pasted into other files; code review and the secret scan remain the other safeguards.
