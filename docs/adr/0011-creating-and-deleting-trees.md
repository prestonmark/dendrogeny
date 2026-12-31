# 0011. Creating and deleting trees

- Status: Accepted
- Date: 2026-12-27

## Context

Every record, membership and permission is tied to a tree ID (ADR 0002, ADR 0009), but until now a tree could only be made by the invite script, and only in an environment with no tree yet. Trying different scenarios, such as an import against a hand-built tree, meant clearing and reusing the one tree. The first release still has no sign-up: everyone who can sign in was invited (ADR 0003).

## Decision

- **Anyone who owns a tree may create another**, from the web app, and becomes its owner. Editors and viewers who own no tree can't. `POST /api/trees` with `{ name }` checks the caller's memberships itself, as it has no tree ID for the shared middleware, and creates the tree and its owner in one transaction. Names are trimmed and 1 to 100 characters, in a schema in `packages/domain` that the invite script shares. Since #144, from the security review (#128), a name can't contain a web address: `://`, `www.`, or something shaped like a domain (a dot with letters or digits before it and two or more letters after, no space), checked after wide dots and invisible characters are evened out. A tree's name goes into invitation emails from the site's own address (ADR 0012), where mail clients turn addresses into links. Names from before then are left as they are; the forms say "Tree names can't contain web addresses."
- **Cloning a tree makes one too** (#199, ADR 0014), for any member of it who owns a tree, with the same name rules and limit.
- **Each person may own at most 20 trees** (409 `tree_limit`). That is plenty for scenarios and keeps a misused account's footprint small.
- **An owner deletes a tree** from its Manage page, confirming with its exact name, as for a clear. `POST /api/trees/:treeId/deletions` starts a clear job marked `deletesTree`, which holds the tree as a clear does: edits and imports are refused with 409 `clear_in_progress`. The clear function deletes the records, imports and person links as for a clear, then the tree's other clear jobs and its members, then, in one transaction, marks the job done and deletes `META`. Members beyond what one transaction holds go just before. Until that transaction the tree keeps its owner, so a failed or timed-out deletion can be started again.
- **The only tree someone owns can't be deleted** (409 `last_owned_tree`), so an owner can always create another.
- **Following a deletion:** `GET /api/trees/:treeId/deletions/:id` is for the tree's owner while the tree exists, and afterwards for the person who started the deletion alone, as their membership has gone. The finished job is the only item left under the tree's key, and expires after 30 days like other jobs. It holds counts, not family data.
- After deleting, the web app goes to the list of trees with a message, rather than straight to a remaining tree.

## Consequences

- An owner can keep separate trees for separate scenarios, and remove them, without touching AWS.
- The clear function's role gains `dynamodb:DeleteItem`, for the deletion's last transaction.
- Inviting members to a new tree still needs the invite script until member management arrives in Milestone 5.
- There's no undo: point-in-time recovery remains the safety net for a mistaken deletion, as for a clear.
