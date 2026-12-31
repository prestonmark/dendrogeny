# 0009. Family data API

- Status: Accepted
- Date: 2026-12-26

## Context

Milestone 3 builds the API for the family data in ADR 0008: the tree graph that the browser works from (ADR 0002), the full records, editing, GEDCOM import and export, and clearing a tree. Milestone 4's forms will add people and relationships through it. The endpoints are built in separate issues (#57 to #65), so they need one design for routes, errors, versions and limits.

The limits that shape it:

- DynamoDB: an item holds at most 400 KB, and a transaction at most 100 items and 4 MB.
- API Gateway HTTP API: a request is at most 10 MB, and the integration times out after 30 seconds.
- Lambda: a response is at most 6 MB, including base64 encoding of a compressed body.
- CloudFront doesn't cache `/api/*` (caching disabled), so it doesn't compress API responses either.

Most edits change more than one record. Adding a child creates a person and creates or updates a family. Deleting a person must also remove them from every family.

## Decision

### Routes

Everything is under `/api`. Tree routes are under `/api/trees/:treeId` and use the shared `requireRole` middleware, which answers 403 for a non-member whether or not the tree exists.

| Route                                         | Role                     | Does                                                              |
| --------------------------------------------- | ------------------------ | ----------------------------------------------------------------- |
| `GET /api/health`                             | none                     | Liveness check, the only route open without signing in            |
| `GET /api/me`                                 | any                      | The caller's user ID and trees (exists)                           |
| `GET /api/trees/:treeId/graph`                | viewer                   | Compact copy of every person and family (#58)                     |
| `GET /api/trees/:treeId/people/:id`           | viewer                   | One full person (#59)                                             |
| `GET /api/trees/:treeId/families/:id`         | viewer                   | One full family (#59)                                             |
| `GET /api/trees/:treeId/sources/:id`          | viewer                   | One full source (#59)                                             |
| `GET /api/trees/:treeId/sources`              | viewer                   | Every source's ID and title, for choosing a citation (#59)        |
| `POST /api/trees/:treeId/changes`             | editor                   | Creates, updates and deletes, applied atomically (#60)            |
| `POST /api/trees/:treeId/imports`             | owner                    | Starts an import and returns an upload link (#61)                 |
| `GET /api/trees/:treeId/imports`              | owner                    | The merged import under way, if any (#203, ADR 0014)              |
| `GET /api/trees/:treeId/imports/:id`          | owner                    | An import's state and report (#61)                                |
| `POST /api/trees/:treeId/imports/:id/apply`   | owner                    | Applies the matches accepted for a merged import (#202, ADR 0014) |
| `POST /api/trees/:treeId/imports/:id/rematch` | owner                    | Matches a merged import's file again (#202, ADR 0014)             |
| `POST /api/trees/:treeId/exports`             | viewer                   | Writes a GEDCOM file and returns a download link (#64)            |
| `POST /api/trees/:treeId/clears`              | owner                    | Starts deleting every person, family, source and import (#63)     |
| `GET /api/trees/:treeId/clears/:id`           | owner                    | A clear's state and counts (#63)                                  |
| `PUT /api/trees/:treeId/home-person`          | owner                    | Sets or clears the tree's home person (#83, ADR 0010)             |
| `PUT /api/trees/:treeId/my-person`            | viewer                   | Sets or clears the caller's own person (#83, ADR 0010)            |
| `POST /api/trees`                             | owner of any tree        | Creates a tree owned by the caller (#109, ADR 0011)               |
| `POST /api/trees/:treeId/deletions`           | owner                    | Starts deleting the whole tree (#109, ADR 0011)                   |
| `GET /api/trees/:treeId/deletions/:id`        | owner, or who started it | A deletion's state and counts (#109, ADR 0011)                    |
| `POST /api/trees/:treeId/clones`              | viewer who owns a tree   | Copies the tree into a new one (#199, ADR 0014)                   |
| `GET /api/trees/:treeId/clones/:id`           | owner of the new tree    | A clone's state and counts (#199, ADR 0014)                       |
| `GET /api/trees/:treeId/history`              | viewer                   | The tree's history, 50 entries a page (#195, ADR 0014)            |
| `GET /api/trees/:treeId/history/:id`          | viewer                   | One history entry, with its copies (#195, #196, ADR 0014)         |
| `GET /api/trees/:treeId/people/:id/history`   | viewer                   | One person's changes; families and sources alike (#196)           |
| `GET /api/trees/:treeId/media`                | viewer                   | Photos and documents, and what each is linked to (#233, ADR 0015) |
| `GET /api/trees/:treeId/media/:id`            | viewer                   | One photo's or document's full record (#233, ADR 0015)            |
| `POST /api/trees/:treeId/files`               | editor                   | Links to upload a photo or PDF (#235, ADR 0015)                   |
| `POST /api/trees/:treeId/files/:fileId/check` | editor                   | Keeps an uploaded file, or refuses it (#235, ADR 0015)            |
| `POST /api/trees/:treeId/file-links`          | viewer                   | Links to view up to 100 files (#235, ADR 0015)                    |

Roles are ordered: an owner can do everything an editor can, and an editor everything a viewer can. Any member may export, because members can already see everything. Member management (Milestone 5) and tree settings such as the home person (Milestone 4) will follow the same pattern.

IDs in paths are UUIDs. A malformed one gets 400; a record that doesn't exist, or belongs to another tree, gets 404, with nothing to say which.

### Errors

Every error is JSON with a stable `error` code, which the web app turns into words:

```json
{
  "error": "invalid_request",
  "issues": [
    {
      "path": ["changes", 0, "record", "names", 0],
      "code": "custom",
      "message": "A name needs a given name, surname or nickname"
    }
  ]
}
```

| Status | `error`                                                                          | When                                                                                                   |
| ------ | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 400    | `invalid_request`                                                                | Bad JSON, malformed ID, or a body that fails its schema. `issues` gives paths and codes                |
| 400    | `invalid_reference`                                                              | A family names a person, or a citation names a source, that won't exist after the change               |
| 400    | `confirmation_mismatch`                                                          | Clearing without the tree's exact name                                                                 |
| 401    | `unauthenticated`                                                                | No valid access token                                                                                  |
| 403    | `forbidden`                                                                      | Not a member of the tree, or the role is too low                                                       |
| 404    | `not_found`                                                                      | No such route or record in this tree                                                                   |
| 409    | `conflict`                                                                       | A version is stale, a record to create exists, or a referenced record has gone: `conflicts`            |
| 409    | `tree_not_empty`, `import_in_progress`, `clear_in_progress`, `clone_in_progress` | Import into a tree with records; edit, clear, import or clone while an import, a clear or a clone runs |
| 409    | `tree_changed`, `not_ready`, `expired`                                           | A merged import applied after the tree changed, when it isn't waiting for review, or too late (#202)   |
| 413    | `request_too_large`, `record_too_large`, `change_too_large`                      | See [Limits](#limits)                                                                                  |
| 500    | `internal_error`                                                                 | Anything unexpected; details only in logs, by error type                                               |

Validation issues carry the field path, the Zod issue code and the schema's own message. They never quote the submitted values, so an error response or log can't leak a name or note. 304 is a success, for the graph (below). 412 is not used: record versions travel in the request body, because one change can touch several records, and `If-Match` would need a strong ETag that compressed responses can't have.

### Versions and ETags

- **Record version:** each person, family and source starts at 1 and goes up by 1 each time it changes. Every update and delete names the version the editor started from.
- **Tree version:** the `version` on the tree's `META` item. It starts at 0 and goes up by 1 with every change to people, families or sources: each `changes` request, each import when it finishes or fails, and each clear. Member and settings changes don't affect it, because they aren't in the graph.
- **ETag:** the graph response carries `ETag: W/"<tree version>"`. A request with a matching `If-None-Match` gets `304` with no body, after the role check. The ETag is weak because the same version may be sent compressed or not.
- The graph endpoint reads the tree version **before** the records. A change landing in between then gives newer data under an older ETag, which the next request corrects; the other way round would keep a browser on stale data.
- **No HTTP caching:** every API response has `Cache-Control: no-store`, so family data never lands in a shared computer's browser cache. The web app keeps the graph in memory and sends `If-None-Match` itself when it checks again, such as on returning to the tab or after an edit. A page reload downloads the graph again, a few hundred KB compressed.

### Edits: one atomic changes endpoint

All edits go through `POST /api/trees/:treeId/changes`. There are no per-record write routes.

```json
{
  "changes": [
    { "action": "create", "type": "person", "record": { "id": "…", "sex": "female", "names": [] } },
    {
      "action": "update",
      "type": "family",
      "version": 3,
      "record": { "id": "…", "partners": [], "children": [] }
    },
    { "action": "delete", "type": "source", "id": "…", "version": 2 }
  ]
}
```

- **Types** are `person`, `family`, `source` and `media` (ADR 0015). A request holds 1 to 60 changes, and names each record at most once.
- **The browser makes the UUID** for a new record, so a new family in the same request can name a new person.
- **Updates replace the whole record**, as validated by its schema in `records.ts`. The record leaves out `version`; the change carries it. Forms load the full record first and send back the fields they don't show, including `gedcomId` and raw GEDCOM, unchanged.
- **The server checks the result**, not just each record: every partner and child named by a family, and every source named by a citation, must exist in the tree after the change. Otherwise the answer is 400 `invalid_reference`.
- **Deletes cascade on the server.** Deleting a person removes them from every family, and deletes a family left with no partners and no children. Deleting a source removes every citation to it. Deleting a photo or document removes every link to it (ADR 0015). Deleting a family leaves its people.
- **One DynamoDB transaction** applies everything: the changes, the cascaded updates, a condition check on each referenced record not otherwise in it, the history entry recording who made the edit (#195, ADR 0014), and the tree version increase on `META`. Each update and delete is conditional on its version, and each create on the ID being new.
- **Cascades are protected by the tree version.** A cascading delete reads the records that link to it, then makes its transaction conditional on the tree version it read, so a link added in the meantime can't be missed. If only that condition fails, the server reads again and retries, up to three times.
- **While an import runs**, the `META` item records it, and the transaction's condition on `META` refuses edits with 409 `import_in_progress`.
- **The answer** is 200 with the new tree version, the history entry's ID (#195), and the new version of every record created, updated or deleted, cascades included:

```json
{
  "treeVersion": 42,
  "entryId": "…",
  "records": [
    { "type": "person", "id": "…", "version": 1 },
    { "type": "source", "id": "…", "deleted": true }
  ]
}
```

- **A conflict** changes nothing and answers 409 `conflict`, listing each record that failed: `{ "type", "id", "reason": "changed" | "deleted" | "exists" | "missing", "currentVersion"? }`. The current version comes from DynamoDB's cancellation reasons, without another read. The web app shows the latest copy and lets the editor redo their change.

How Milestone 4's forms use it, for a person X:

| Form          | Changes                                                                                                                                                       |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Add a parent  | Create the parent, then either update X's parents' family when it has one partner, adding them, or create a family with the parent as partner and X as child. |
| Add a partner | Create the partner, and create a family with X and the partner.                                                                                               |
| Add a child   | Create the child, then either update the chosen family of X's, adding the child, or create a family with X as partner and the child.                          |
| Edit details  | Update X with the version the form loaded.                                                                                                                    |
| Delete X      | Delete X; the server removes X from their families.                                                                                                           |

Each is one request, so it all happens or none of it does.

Why not per-record routes: almost every form changes two records, so they would need their own compound routes or a way to undo half a change. One endpoint gives one place for the role check, validation, reference checks, size limits and the tree version, and one set of role tests.

### Upload, import and export

One private S3 bucket, `<project>-<env>-transfers-<account ID>`, holds uploads under `imports/` and exports under `exports/`. The account ID keeps the globally unique name from being taken by anyone else, as for the web bucket. It blocks public access, is encrypted, and deletes every object after one day, or a week for what a merged import keeps under `proposals/` (ADR 0014). Its CORS rules allow uploads, and reading a merged import's proposal, only from the site's own address, and the site's content security policy allows the bucket's address. Object keys hold only IDs, never the file's name, which could name a family.

**Import** (#61, #62), into an empty tree. One with data takes a merged import instead, which starts and uploads the same way with `merge: true`, then waits for its owner's review (#202, ADR 0014):

1. The owner calls `POST /imports` with the file's size in bytes. The API refuses with 409 when the tree has any person, family, source or record kept raw (`tree_not_empty`) or another import is waiting or running (`import_in_progress`).
2. The API writes an `IMPORT#<id>` job in state `waiting` and returns a presigned POST to `imports/<treeId>/<importId>`. The link expires after 15 minutes and limits the size to the stated one, at most 20 MB.
3. The browser uploads the file straight to S3, so it never passes through API Gateway.
4. The upload starts the import Lambda function. It moves the job from `waiting` to `running` with a conditional write, so a repeated S3 event does nothing. In the same transaction it marks `META` with the import ID, the kind of job and the time the mark lapses, the function's timeout of 5 minutes away, so edits (409 `import_in_progress`) and clears wait, and a run that dies can't block the tree. If another run's mark still holds, the job fails with `tree_not_empty`, as the tree won't be empty.
5. It reads and imports the file with `packages/gedcom` and checks the tree is still empty. It writes the people, families and sources in batches, and the records the model doesn't hold, such as repositories and submitters (ADR 0008), as `RAW#<number>` items in file order for export. Then, in one transaction, it marks the job `done` with its counts and report, clears the running mark and increases the tree version.
6. On failure it deletes the records it wrote, marks the job `failed` with a code, clears the running mark and increases the tree version, so browsers that saw part of the import load the graph again.
7. It deletes the uploaded file when it finishes.

A job's states are `waiting`, `running`, `done` and `failed`; a merged import has `matching`, `review` and `applying` in place of `running`. A failed job has a code such as `unreadable_file`, `unsupported_encoding`, `tree_not_empty`, `file_too_large`, `record_too_large` or `internal_error`. The job item also holds the user ID who started it, the stated size and its times, and DynamoDB deletes it 30 days after it was created. Reading a job reports a `waiting` job past its link's expiry as failed with `not_uploaded`, and a `running` job past the function's timeout as failed with `timed_out`; either no longer blocks a new import, and a timed-out run's records are removed by clearing the tree.

The report is `ImportReport` from `packages/gedcom`: counts, warning and problem codes with their first line numbers, and raw tags kept. It never holds text from the file, so it is safe to store and show (ADR 0005).

**Export** (#64): `POST /exports` reads every record, including those kept raw, writes GEDCOM 5.5.1 to `exports/<treeId>/<exportId>.ged`, and answers 200 with a presigned GET link that expires after 15 minutes, the file name and the expiry. The file name, the tree's name and the date made safe for file systems, is set as the object's `Content-Disposition` when it is written, so it isn't part of the link. The file goes through S3 because Lambda responses are capped at 6 MB. Records are written in the order of their GEDCOM IDs, so a file exported again keeps the order of the one imported, with records made in the app after them. Exports run within the request, so they must finish inside the API function's 10 seconds. At 512 MB, 10,000 people and 5,000 families timed out in dev: reading the records takes most of the time, and the function had about a third of a CPU for decoding, sorting and writing. The function now has 1024 MB, and the sort shares one collator.

**Clear** (#63), in the background, as an import runs:

1. The owner calls `POST /clears` with `{ "confirm": "<the tree's exact name>" }`. In one transaction, the API stores a `CLEAR#<id>` job as `running` and marks `META` with the job's ID, the kind of job and the time the mark lapses, 5 minutes away, as an import does. It refuses with 409 `import_in_progress` or `clear_in_progress` while another job's mark holds.
2. It invokes the clear Lambda function asynchronously with only the tree and job IDs, and answers 202 with the job. If Lambda refuses the event, the job fails with `internal_error` and the tree is freed.
3. The function deletes every person, family, source, record kept raw and import job, two batches at a time, retrying throttled items. It keeps the tree's `META` item, its members and clear jobs. A job still waiting for its upload is deleted, and its upload is then skipped.
4. In one transaction, it marks the job `done` with how many of each kind it deleted, clears the mark and increases the tree version.
5. It stops 20 seconds before the function's 5-minute timeout and fails the job with `timed_out`, and fails it with `internal_error` on any other error; either way it clears the mark and increases the tree version, so browsers load what is left. The owner can clear again.

While a clear runs, edits and new imports are refused with 409 `clear_in_progress`; members can still read the graph and export. Lambda retries a failed run twice; a run for a job that isn't running, or arrives after the timeout, does nothing. `GET /clears/:id` reports a job still `running` past the timeout as failed with `timed_out`, and DynamoDB deletes the job 30 days after it started. Point-in-time recovery is the safety net for a mistaken clear.

The clear ran within the request at first, but one tree is one DynamoDB partition, which takes about 1,000 writes a second: in dev, clearing 10,000 people and 5,000 families was throttled after about 2,000 deletes, and can't fit in the API function's 10 seconds at any speed. The clear function has its own role, with only the table, so the API's role gains only `lambda:InvokeFunction` on it. The permissions boundary allows invoking the environment's own functions for this.

### Limits

| Limit                      | Value                                                                                            | Error                                                                 |
| -------------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| JSON request body          | 1 MB                                                                                             | 413 `request_too_large`                                               |
| One stored record, as JSON | 300 KB, under DynamoDB's 400 KB                                                                  | 413 `record_too_large`, with the record's type and ID                 |
| One `changes` request      | 60 changes; 100 transaction items and 4 MB once cascades, checks and the history entry are added | 400 `invalid_request`; 413 `change_too_large`                         |
| GEDCOM upload              | 20 MB                                                                                            | Refused by S3; the job fails with `file_too_large` if it gets through |
| API function's run time    | 10 seconds, under API Gateway's 30, with 1024 MB                                                 | API Gateway's own timeout error                                       |

The graph and exports must handle a 10,000-person tree within the API function's 10 seconds, and clears within the clear function's 5 minutes, and the graph must stay well under 6 MB. The API compresses the graph itself, because CloudFront doesn't compress uncached responses. Imports run in the background with a timeout of 5 minutes.

### Schemas

Request and response schemas are Zod schemas in `packages/domain`, alongside `me.ts`, so the API validates requests and the web app checks responses with the same definitions. Each issue adds those for its routes: the error body and `changes` (#60), the graph (#58), records and the source list (#59), import jobs (#61), exports (#64) and clear jobs (#63). An OpenAPI document can be generated from them later; the web app doesn't need one while it shares the schemas.

### Logging

The API logs the route, status, tree ID, user ID, counts, durations and error codes. It never logs request or response bodies, validation values, file names or record contents (CLAUDE.md).

## Consequences

- Forms build lists of changes and make UUIDs, instead of calling a route per record. Every edit has the same version checks, reference checks and size limits, and is tested once per role.
- Every write updates the tree's `META` item, so writes to one tree happen one at a time. That suits a handful of editors; many people editing at once would see retries.
- Updates replace whole records, so a form that drops a field it doesn't show loses data. Milestone 4's form tests must check that raw GEDCOM and citations survive an edit.
- Deleting a source cited by roughly a hundred records, or a person in that many families, doesn't fit in one transaction and is refused with 413 `change_too_large`. If a real tree needs it, cascades can move to several transactions.
- A retried request whose first answer was lost gets 409, and the web app reloads the record.
- A page reload always downloads the graph, in exchange for keeping family data out of the browser's disk cache.
- Members can briefly see a partial tree while an import or a clear runs. Imports only go into an empty tree; merging comes after launch.
- The API function has 1024 MB, not the 512 MB it started with, for the CPU that comes with it. Lambda charges by memory and time, so a request that finishes in half the time costs about the same.
- #61 names the bucket `uploads`; it is `transfers` here, because exports share it, with the account ID added when #61 was built.
