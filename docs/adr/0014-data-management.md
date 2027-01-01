# 0014. Data management

- Status: Accepted
- Date: 2026-12-30

## Context

The first release left several things out (roadmap): merging an import into existing data, duplicate detection and change history. Milestone 8 adds them, as the owner asked:

- every member can download the tree;
- the app records who changed what, shows it, and can put things back;
- members can clone a tree;
- duplicate people can be found and merged;
- a GEDCOM file can be imported into a tree that already has people, merging records that match.

Today, only owners can download, from the Manage page, though the API already lets any member export (ADR 0009). Records carry only `updatedAt`, so nothing says who changed them. A downloaded file has GEDCOM IDs such as `I23`, which every file reuses, so a file that comes back can't be matched to the records it came from. One edit is already a single DynamoDB transaction of up to 100 items (ADR 0009), so it has no room for an old copy of each record it touches.

The owner agreed these points while planning (#192):

- Any member may download, and each download is recorded.
- History is visible to all members. It's kept for the life of the tree and survives a clear.
- Any member who owns a tree may clone one they belong to.
- A merged import writes nothing until the owner has reviewed its matches. Where a match differs, the tree's existing details win, and conflicting facts are listed for the owner to fix.
- Undoing a change and restoring an earlier version are included.

## Decision

### Downloading (#193)

- **Download as GEDCOM** moves from the Manage page to the Tree menu, for every member. The Manage page keeps no copy of it, so there's one way to download. The API doesn't change.
- **Each download is recorded** in the history (below), so owners can see who has taken a copy of living relatives' details.
- The help page explains downloading and asks members to share the file with care. The privacy page says any member can download.

### Permanent record IDs (#194)

- **Export writes `_UID`** on each person, family and source, as the record's last line, before only the IDs of people merged into them: the record's UUID as 32 upper-case hex digits without hyphens, the form many programs use. Gramps 6 keeps a person's or family's `_UID` and writes it back, but ignores one on a source, so sources that go through Gramps come back with new IDs and are matched on their title and author instead (checked in #194 with the synthetic sample).
- **Import reads `_UID`**, and GEDCOM 7's `UID`, directly on a person, family or source. It accepts 32 hex digits, 36 (the last 4 being a checksum that some programs add, which is ignored), or a hyphenated UUID, optionally in braces. When the value is a valid UUID and no other record in the file or tree uses it, it becomes the record's ID. So a downloaded file imported into an empty tree gives its records their original IDs.
- **Any other `_UID`**, such as 128 bits that aren't a valid UUID, is kept raw, as unmapped GEDCOM is now (ADR 0008), and written back on export before the record's own. Matching (below) still compares it. When a record has several UUIDs, the first becomes its ID and the rest stay raw.
- A repeated or malformed `_UID` stays raw with a warning in the import report (`repeated-uid`, `malformed-uid`), with its line number; the warnings list is where the report explains record-level issues. A record whose `_UID` repeats an earlier record's gets a new ID.

### History

#### Where it's kept

History has its own partition, `HIST#<treeId>`. So the graph, export and clear, which read the tree's partition by key prefix, don't change, and a busy history adds nothing to their reads.

| Item  | SK                             | Holds                                                                       |
| ----- | ------------------------------ | --------------------------------------------------------------------------- |
| Entry | `ENTRY#<entryId>`              | Who, when, the kind, and the records or counts. Never names or family data. |
| Copy  | `RECORD#<type>#<id>#<entryId>` | The record before and after that entry, compressed.                         |

- **Entry IDs are UUIDv7** (RFC 9562), which start with the time in milliseconds. So entries sort by time, a range of times is a range of sort keys, and an entry is read by its ID alone. Entries made in the same millisecond sort in no particular order.
- History is kept for the life of the tree. A clear keeps it, and the clear itself is an entry.
- Deleting a tree deletes the whole `HIST#<treeId>` partition, in the clear function, before the tree's last transaction (ADR 0011).

#### Entries (#195)

- **Every changes request writes one entry in its own transaction.** It holds the caller's user ID, the time, the tree version the edit made, and the request's records (type, ID, action and version), cascades included. A deletion names the version deleted; the others, the version written. The transaction now has room for 98 records, checks and member links, besides the entry and the tree's version. A request that fails writes no entry. The answer gives the entry's ID, so the web app can offer to undo it.
- **An entry also says what the edit did to photos and documents** (#243), as `media`: each one's ID, file ID and format, and whether it was added, edited, deleted, linked or unlinked, up to 100 of them. Lists of changes can then say "Linked a photo to…" and show its small version, without reading copies. To tell what was unlinked, the API reads the stored copy of every record an edit updates. Entries made before this have no `media`, so they say less.
- **Each record written carries the entry's ID** as `changeId`, so the history function (below) can join copies to the entry. A write without an entry, which only tests make, takes `changeId` off what it updates, so a later write is never joined to an older entry.
- **The changes request gains an optional `about`**, which labels the entry: `{ kind: 'merge', kept, merged }`, `{ kind: 'undo', entryId }` or `{ kind: 'restore', entryId, type, id }`. It's a label only: the records in the entry come from the plan, as now. The API checks that an undo or restore names an edit in this tree's history, and that a restored record is one the edit changed; otherwise it answers 400 `invalid_request`.
- **Other actions write one summary entry** (#209), in the same transaction as the change, so a refused change writes none. Each has a `kind`; the edits above are `edit`.

  | Kind              | Holds                                                        | Written when                                                                                                 |
  | ----------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
  | `home_person`     | the person's ID, or none when cleared                        | the home person is set or cleared                                                                            |
  | `rename`          | nothing: the name is the family's own text                   | the tree is renamed, which becomes a transaction                                                             |
  | `member_invited`  | the member's user ID and role                                | an invitation is sent                                                                                        |
  | `member_role`     | the member's user ID and new role                            | a role changes; giving the same role again writes none                                                       |
  | `member_removed`  | the member's user ID                                         | an owner or the site admin removes them, or deletes their account                                            |
  | `member_left`     | nothing: the one who left made it                            | a member leaves, or deletes their own account                                                                |
  | `import`          | the job's ID, `done` or `failed`, counts or the failure code | a running import finishes or fails, by whoever started it; a merged one also when it starts applying (below) |
  | `clear`           | as for imports, and `deletesTree` for a failed deletion      | a running clear finishes or fails, by whoever started it                                                     |
  | `download`        | nothing                                                      | a download, after the file is saved and before its link is given                                             |
  | `history_removed` | the record's type and ID                                     | an owner removes one record's history (#211)                                                                 |
  - Counts are people, families and sources.
  - A job that never ran writes none: an import refused while another holds the tree, or an event delivered twice. Neither does an import or clear past its timeout, which is only reported as timed out when read.
  - A tree deletion that finishes deletes the history, so it adds nothing. One that fails is recorded, as the tree and its history are still there.
  - The site admin's entries are marked `admin`, from the admin routes and their account deletions.
  - Clones add their own entries with #199.
  - **A merged import's entry is written as `started` when applying starts** (#202), because copies are only saved while their entry exists. The same entry is then updated to `done`, with what was added and what was `changed`, or to `failed`. Matching writes no entry. A run that dies leaves it as `started`.
  - Only edits and merged imports change records, so only their entries have copies. An import deletes nothing, so only edits are matched to deletions.

- **Not recorded:** "This is me" links, which are each member's own choice, and admin actions that don't touch a tree.
- History starts when #195 ships. Earlier changes aren't recorded.

#### Copies (#196)

- **DynamoDB Streams**, with old and new images, feed a history function. Its event source mapping is filtered to people, families, sources, and media (ADR 0015): creates and updates carrying `changeId`, and every deletion. Other writes never invoke it.
- **For a write carrying `changeId`**, the function saves the old and new copy under that entry. A record changed for the first time still gets its old copy, from the stream's old image.
- **A deletion carries no `changeId`**, because DynamoDB can't set attributes on a delete. The function finds its entry instead: the transaction committed the entry before the stream saw the deletion, so a query of the tree's entries from 5 minutes before to 2 minutes after finds the one listing the record as deleted at that version. Entry IDs start with their time, so that's a range of sort keys, read once per tree per batch. The window is wide because DynamoDB Local gives stream times to the minute. Deletions with no entry, from clears, tree deletions and failed imports, are skipped.
- **A record deleted, made again with its ID and deleted again** soon after matches two entries. One record's writes are saved in stream order, and each deletion takes the first matching entry that doesn't hold another deletion's copy.
- **Writes without `changeId` are skipped**: imports, clones and the creates of a merged import. Their summary entry is enough. A merged import's updates carry its entry's ID, so each updated person's history shows what the import changed. Its entry doesn't list the records, of which there can be thousands.
- **Copies are compressed** with gzip. A record is at most 300 KB (ADR 0009), so a pair almost always fits one item. One that doesn't is split into two items, `…#before` and `…#after`.
- **Saving is idempotent**: each copy carries the stream position it came from, and is put only if it isn't there. A repeated batch finds its own copies and writes nothing new.
- **A copy is saved only while its entry exists**, in a transaction that checks it. So an edit just before a tree deletion can't leave family data behind once the tree's history has gone.
- **Copies under one entry are saved together** (#227): up to 49 records in a transaction, which checks the entry once. DynamoDB refuses transactions that meet on an item, and every copy's meets on its entry, so one tree's copies are also saved one transaction at a time. A transaction refused because DynamoDB was busy is tried again for a few seconds. If one record can't be saved, the others under its entry are saved one by one. In dev, all 4,844 copies of a 5,000-person merged import were saved 9.4 seconds after it finished.
  - At first each copy had a transaction of its own, 10 at once. A merged import that changed 4,844 records in dev had its copies saved at about 10 a second, with over 4,000 refused.
- **Retries:** the function reports the first record that failed, and Lambda retries the batch from there, splitting it in half to isolate a bad record. Stream records that still fail go to an SQS queue, which keeps their positions for 14 days, and the function logs counts and error types. Their entries still exist, without copies, and the history says no details were kept.
- **Locally**, a reader drains DynamoDB Local's stream and hands the records to the same code, as Lambda would: tests when they choose, and the local server every second.

#### Who's shown

The API puts names to user IDs when history is read, from the tree's members and their accounts:

- a current member with a display name: that name;
- a current member without one: "A member";
- owners also see each current member's email, as on the Members page;
- the caller's own entries are marked, so the web app can say "You";
- anyone no longer a member, because they left, were removed or deleted their account: "A former member";
- the site admin acting from the admin pages: "The site admin".

Display names were seen only by their owner (ADR 0012). Now the members of a tree see them in its history. Your account says so, and the privacy page explains the history.

#### Reading history (#195, #196, #197, #214)

| Route                                       | Role   | Gives                                                                                  |
| ------------------------------------------- | ------ | -------------------------------------------------------------------------------------- |
| `GET /api/trees/:treeId/history`            | viewer | Entries, newest first, 50 a page, with who made each one (#195)                        |
| `GET /api/trees/:treeId/history/:entryId`   | viewer | One entry (#195), with its copies (#196)                                               |
| `GET /api/trees/:treeId/people/:id/history` | viewer | A person's copies, newest first, with their entries; families and sources alike (#196) |

- **An entry gives each record's copies** in its order. A copy not saved, because the function hasn't run yet or failed, says `not_kept`.
- **A record's history** gives 20 changes a page, each with its entry and the record before and after. A deleted record's history is still there; another tree's record has none in this tree.
- **Answers carry at most 3 MB of records**, so they stay well inside Lambda's 6 MB response limit however large the records. A record's page ends early with a cursor; an entry marks the copies past it `too_large`, for their records' own history.

- **Paging** uses an opaque cursor naming only the last entry's ID, so a page can't leave the tree's history. A cursor the API didn't give gets 400 `invalid_cursor`.

- **The web app names people** from the graph it already has. For people no longer in the tree, the API adds the name from the latest copy.
- **Differences between two copies** are pure functions in `packages/domain`, field by field: names, events, attributes, notes, citations, partners, children and each child's relationship to each parent. List items pair first when identical, then by a key: an event or attribute by its type, a citation by its source, a child by the person; names and notes by position. The `raw` GEDCOM fields don't count.
- **Recent changes** is linked from the Tree menu (#197). Each entry says who, what and when, and opens an entry page that lists, record by record, what changed in plain words. While the history function is still saving an edit's copies, the entry page checks again every 2 seconds for up to 2 minutes.
- Each person's **History** is in the person page's More menu, for every member (#214). It lists their changes newest first, each with what changed in their fields and a link to the whole change. A deleted person keeps the page, reached from the change that deleted them and named as the latest copy has them. A record's history lists only changes whose copies were saved, so while the person's current version is newer than the latest listed, the page checks again every 2 seconds for up to 2 minutes, then says the latest change isn't in the history yet.

#### Undo and restore (#198)

Owners and editors put things back through the changes endpoint. The web app builds the changes from the copies, so they pass the same checks, references and conflict rules as any edit.

- **Undo a change** reverses each of its records: a create becomes a delete, an update puts back the old copy, and a delete recreates the record with the same ID. Each change carries the version the entry left, so a record changed since gives the usual 409 `conflict`, which the page explains.
- **Versions go on after a deletion.** A record made again carries `deletedVersion`, the version it was deleted at, and gets the next one. Starting again at 1 would let an old entry, or a form opened before the deletion, match a version that now means something else. After a clear and an import of the same file, versions do start again at 1, so an undo from before the clear could match a later version; that undo can itself be undone.
- **Cascades are reversed with the rest**, because the entry lists them. So undoing a deletion puts the person back in their families.
- **Links to a deleted person** as the tree's home person or a member's "This is me" aren't put back.
- **Restore this version** makes one copy the current record, carrying the current version. A deleted record is recreated from it, without its family links: the page points to undoing the deletion for those. It's offered on a person's history, which ends with how they were before the first change kept, so someone imported can go back to the file's version. Families and sources have no history page, so they're put back by undoing.
- **Missing references:** a restore that names people, families or sources that no longer exist is refused (409 `conflict`, reason `missing`). The page names what's missing, from its latest copy, and links to the change that deleted it, so it can be put back first. It doesn't restore them silently.
- **Limits:** a restore needing more than one request's 60 changes is refused with a message.
- **Can't be undone:**
  - summary entries: imports, merged imports, clears, downloads, member changes and renames;
  - entries whose copies are missing.

  A merged import's updated people can each be restored individually from their own history. Point-in-time recovery remains the safety net for an import or clear.

- An undo or restore is itself an entry, labelled with what it undid. It can be undone in turn.

#### Removing one record's history (#211)

A request to remove someone's details covers the history too. `DELETE /api/trees/:treeId/{people,families,sources,media}/:id/history`, for owners, removes every copy kept of one record, in the tree or deleted from it.

- **Entries stay**, so the history still shows who changed what and when. Each copy is replaced by an item with the same key that says `removed` and holds only IDs, so the record's own history still lists its changes, and entries say `removed` rather than `not_kept`.
- **A mark comes first**, `REMOVED#<type>#<id>`, in one transaction with a `history_removed` entry. It holds the removal's entry ID. The history function saves a copy only if the record has no mark or the edit's entry is later than the mark, so copies still on their way are never saved; it leaves the `removed` item instead.
- **Not atomic**, as a record can have any number of copies. If it fails partway, the owner is told, and doing it again removes the rest. Each entry's copies go in one transaction.
- **Files only its copies needed go too** (#243): a deleted photo's, or a person's earlier main photos (ADR 0015).
- **Later edits keep copies again**, and the first holds the record as it was before that edit. So to remove someone completely, delete them first, then remove their history. The dialog says so.
- **Changes with a removed copy can't be undone**, not even for the other records in them.
- **Other records' copies aren't touched**, such as a note about the person on a relative.
- **In the web app** it's on the person's History page. Families, sources and photos have no history page, so it's in their sections of a change's page.
- Backups keep removed copies for up to 35 days, so a restore brings them back: the restore runbook has a step to remove them again.

### Cloning a tree (#199)

- **Who:** any member of the source tree who owns a tree, the same rule as creating one (ADR 0011). The 20-tree limit and the tree name rules apply.
- **`POST /api/trees/:treeId/clones`** with `{ name }` checks the caller's role in the source tree, and that it isn't held by an import or clear. In one transaction it:
  - creates the new tree, with the caller as its only owner;
  - stores a `CLONE#<id>` job in the new tree;
  - holds the new tree with a running mark of kind `clone`;
  - writes an entry in each tree: "Cloned" in the source and "Copied from another tree" in the new one, without the source's name.

  It then starts the job and answers 202 with the new tree and the job. If the job can't be started, it fails the job and still answers with both, as the new tree is already in the member's list.

- **The job runs in the import function**, invoked by the API as the clear function is. It reads a consistent copy of the source: the tree version, every record, then the version again, retrying up to three times if it moved. The source isn't held, so members keep editing it. Imports and clears change records but only move the version when they finish, so a copy also counts as moved if one of them holds the source at either end; that, or a third moved copy, fails the clone with `source_changed` before anything is written. The job then writes the copy into the new tree in batches, and finishes in one transaction that marks the job done, releases the new tree and increases its version.
- **What's copied:**
  - people, families, sources and records kept raw;
  - "not the same person" marks (below);
  - the home person.

  Members, "This is me" links, jobs and history aren't copied. **Records keep their IDs**, so a download of the clone carries the original IDs and can be merged back into the source exactly.

- **Only one run writes.** A run claims the job before it reads anything, and any other run of the same job does nothing. Lambda can deliver an event twice, and a second run could copy another version of the source, or overwrite edits made after the first finished. So a run that dies isn't retried: the clone times out.
- **While it runs**, the new tree refuses edits with 409 `clone_in_progress`. `GET /api/trees/:treeId/clones/:id`, for the new tree's owner, gives the job's state. The web app shows progress, then opens the new tree.
- **A failed or timed-out clone** releases the new tree and leaves what was written. The owner deletes that tree, which removes its clone job too, and clones again.

### Finding duplicates (#200)

A matcher in `packages/domain`, with no I/O, scores a pair of people and is shared by the duplicates page and merged imports.

- **Names:** accents, case and punctuation are folded, as search does. Given names are compared whole, by initial, and through a short list of common nicknames and other spellings. Surnames, including other names such as married ones, are compared exactly or by their Soundex code. "Jr." against "Sr." lowers the score. A name alone isn't enough to suggest a match.
- **Dates:** birth, baptism, death and burial dates are compared by what they allow, so "about 1850", "between 1849 and 1851" and a bare year can agree.
- **Places, sex and relatives:** places are compared after folding. Parents, partners and children who themselves match raise the score, and clearly different ones lower it.
- **Not a match at all:**
  - a definite sex that differs;
  - given names with nothing in common, which keeps twins apart but misses a misspelled name that isn't in the list;
  - dates that can't both be true, such as exact birth dates more than two years apart, or one person's death before the other's birth;
  - someone who looks as much like the other's parent, with no parent or partner in common: a father and son of the same name;
  - in one tree, a person and their own ancestor, descendant or partner.
- **Candidates:** pairs are only compared when they share a surname code and a birth decade, or an adjacent one, or when either birth is unknown. That keeps two 10,000-person sets to a few seconds. People without a surname are compared with each other, and people with no names only by permanent ID.
- **Permanent IDs:** the same one is always sure, except in one tree for a person and their own ancestor, descendant or partner, whose merge would be refused. Between a file and a tree, people matched by ID aren't compared with anyone else. Blank IDs, and an ID on more than ten records, are ignored: some programs write one ID on everything.
- **Bands:**

  | Band     | When                                                                                                                          |
  | -------- | ----------------------------------------------------------------------------------------------------------------------------- |
  | Sure     | The same permanent ID; or the same full name, sex and exact birth date, with a matching parent or partner and nothing against |
  | Likely   | Above the likely threshold, with nothing against                                                                              |
  | Possible | Above the possible threshold                                                                                                  |

  The weights and thresholds are one table in the code, tuned by #200's tests.

- **Reasons:** each score comes with its reasons as codes, such as `same_birth_date` or `different_father`. The web app words them.
- **Families** match when their partners match. **Sources** match on title, author and publication after folding. A detail that only one of them gives keeps them apart, since nobody reviews source matches. The same permanent ID matches either.
- **Speed:** two 10,000-person sets take about 0.3 seconds on a laptop, and one such tree against itself about 0.1. If everyone in the tree shared one surname and had no dates, it would take about 6.

### Merge rules (#201, #202)

The same pure functions merge two people by hand and apply a merged import. One record is kept; the other is merged into it.

- **The kept record's single facts win:** sex, unless it's unknown, and its first name stays first. Its ID, version and GEDCOM ID stay.
- **Added from the other:**
  - names not already held;
  - events and attributes;
  - notes and citations, without exact repeats;
  - raw GEDCOM.
- **Names are joined** when the given name and surname fold to the same and no other part differs. The kept spelling stays and missing parts are filled in.
- **Birth and death are joined** when nothing they say differs: dates that can both be true, one place or the same in more detail, and the same cause, description and age. The more exact date and the more detailed place stay, missing details are filled in, and notes and citations are combined.
- **Other events** can happen more than once, so they're joined only when they're surely one: the same type, nothing that differs, and the same date or a day and the year it's in; or no dates, and the same place or description. An event that only says it happened joins any of its type. Otherwise both are kept, even two baptisms.
- **Facts**, such as an occupation, are joined on the same type and value, unless their dates or places differ.
- **The merged person's ID stays** on the kept person as a raw `_UID`, so a file downloaded before the merge still matches either record. Export writes it after the person's own, which import takes first.
- **Conflicts** are facts that should appear once, such as sex, birth or death, and differ. The rules list them. Merging by hand asks the editor to choose, and takes the chosen event whole: half of each would be a third version. A merged import keeps the tree's fact and reports the conflict.
- **Families move to the kept person.** Two families that become the same couple are joined: their children are combined, and the kept family's relationship of each child to each parent wins. One with a single parent joins the couple's family only when they share a child.
- **Refused:** a merge that would make someone their own partner or ancestor, by any kind of parent.

### Merging two people (#201)

- **Merge with…** in the person page's More menu, for owners and editors, picks the other person. The page shows both side by side, chooses which is kept, and asks about each conflict.
- **The web app builds the merge as one changes request**, labelled `{ kind: 'merge' }`:
  - update the kept person;
  - update the families that move or join;
  - delete the joined families;
  - delete the merged person.

  The usual checks apply, it's one entry, and it can be undone. A merge needing more than 50 changes is refused with a message.

- **The API checks the label**, since links follow it: the changes must update the kept person and delete the merged one, or it answers 400. If the merged person is in a stored family that the request doesn't name, having joined it since the page loaded, it answers 409 rather than let the deletion take them out of it.
- **Links move:** if the merged person was the home person, or anyone's "This is me", the kept person takes their place in the same transaction. Undoing the merge doesn't move them back.

- **Possible duplicates** is a page linked from the Tree menu for owners and editors. `GET /api/trees/:treeId/duplicates` (editor) runs the matcher over the tree's full records on request and gives the likely and possible pairs with their reasons. It gives at most 200, most likely first, with how many there are.
  - **Measured in dev**, with made-up trees: a realistic one of 10,000 people takes 2.7 to 4.8 seconds, usually 2.8, against 1.1 to 1.9 for the graph, and uses at most 306 of the function's 1,024 MB.
  - 10,000 people who all share one surname and have no dates pass the API's 10 seconds. That should start at about 3,500 such people, far from any real tree so far. If a tree gets there, this becomes a background job.
- **"Not the same person"**: `POST /api/trees/:treeId/distinct-people` (editor), with `{ people: [a, b] }`, stores `TREE#<treeId>` / `DISTINCT#<a>#<b>`, with the IDs in order, so the pair isn't suggested again. Clears and tree deletions delete these marks. Clones copy them. They don't change the tree version, aren't in the history, and can't be taken back in the app, though the two can still be merged from either's page.

### Importing into a tree with data (#202, #203)

Importing into an empty tree works as before. A tree with data takes a merged import, which the owner reviews before anything is written.

1. **Start:** the owner calls `POST /imports` with `{ size, merge: true }`. It isn't refused as `tree_not_empty`. Starting any import discards a merged import still waiting for review, which then reports `replaced`.
2. **Upload:** as now.
3. **Matching:** the upload starts the import function. It moves the job to `matching`, without holding the tree. It reads the file and a consistent copy of the tree (version, records, version again), and runs the matcher. It then writes a proposal to `proposals/<treeId>/<importId>.json`, gzipped, copies the file beside it, and moves the job to `review` with the tree version it matched against.

   The proposal lists:
   - each file person's matches, best first and at most 5, with bands and reasons, and the facts that differ;
   - every person and family in the file, in brief, and the full details of those who may match, without raw GEDCOM;
   - counts: people by their best match's band, or new; sources matched and new; and families in the file. How families match depends on the people accepted, so it isn't known yet.

4. **Review:** `GET /imports/:id` gives the counts and a 15-minute link to the proposal, as for exports. The review page loads it, groups people by band, shows each pair side by side, and pages long lists so a 5,000-person file works on a phone. The owner accepts or rejects each match, or accepts all of the "sure" or "likely" group at once, but never the "possible" one. A match not accepted becomes a new person.

   - Nothing is accepted beforehand. The page says how many matches are unanswered, and so would be added as new, before it applies them.
   - Those whose facts differ come first in their group, with both sides' facts. Someone in the tree can be matched with only one of the file's people.
   - The page has its own address, `/trees/:treeId/imports/:id`, and shows the import from matching to its report, so loading it again loses nothing. `GET /imports` gives the merged import that is matching, waiting for review or applying, so that Manage this tree leads back to it.
   - Answers are kept in the browser as record IDs only, until the import ends. The API holds none before Apply, so they don't follow the owner to another device.
   - After the tree changes, `rematch` keeps the answers that are still proposed. An expired import can't be matched again, as its file is gone, so the page offers to import it again.

5. **Apply:** `POST /imports/:id/apply` with `{ treeVersion, accept: [{ file, person }] }`. The file side is the record ID the person gets when the file is read, since some files give no GEDCOM IDs or repeat them. The IDs made up for a file come from the import's ID, so reading it again gives the same ones. Only proposed pairs are accepted, and each person only once: anything else is a 400. The API checks the tree version hasn't moved: if it has, it answers 409 `tree_changed`, and the page offers `POST /imports/:id/rematch`, which runs matching again on the stored file. Otherwise, in one transaction, it moves the job to `applying` and holds the tree as an import does, then starts the import function.
6. **Writing:** the function applies the merge rules with the tree's records kept.
   - Families match when their partners map onto the same tree family, or for one-parent families, the same parent and a shared child.
   - A child given different birth parents by the file keeps both sets, and it's reported as a conflict. A link that would make someone their own ancestor is left out and reported too.
   - Sources match as the matcher says, and citations point to the tree's source, which gains any detail it lacks.
   - A person whose match wasn't accepted is added as new. If the tree already has their permanent ID, they get another.
   - The file's raw records are added unless the tree already keeps an identical one. Their GEDCOM IDs are renumbered where they clash, with the links to them. The "Unknown" submitter and the repositories with only a name that our own downloads make up aren't added.
   - It writes in batches. Updates carry the merged import's entry ID, so copies are kept. It then marks the job `done` with its report, updates the entry with counts, releases the tree and increases its version. A tree unchanged by its own download gets no writes to its records.
7. **The report** holds counts and, for each conflict, the tree person's ID and the kind of fact. It lists at most 500 conflicts, with how many there are. Like today's report, it holds no text from the file (ADR 0009). The page links to those people, so the owner can fix them.

- **Proposals and their files expire after 7 days**, with their own lifecycle rule in the transfers bucket. An expired job reports `expired`. They're deleted sooner once the import is applied, fails or is replaced, or when the tree is cleared or deleted. Only an import that can be matched again, or whose run died, leaves them for the rule.
- **The job's new states** are `matching`, `review` and `applying`. Its new failures are `tree_changed` (when the tree moves during matching, after which `rematch` can try again), `expired` and `replaced`.
- **A failed or timed-out apply** leaves part of the file written. It releases the tree, the report says so, and the history entry records it. As for imports, a repeated run does nothing. Point-in-time recovery is the fallback.
- **Owner only**, like imports. A 10,000-person tree with a 5,000-person file must finish within the function's 5 minutes. On a laptop with DynamoDB Local (#202), matching takes about 0.5 seconds and applying another 0.5, with a proposal of 1.1 MB gzipped. In dev the function took 6.9 seconds to match and 17.1 to apply, changing 4,689 people, with at most 320 of its 1,024 MB. Ending the import updates the entry that the history function is checking for its copies, so that is tried again if they meet (#227).

### Routes

| Route                                                          | Role                   | Does                                                     |
| -------------------------------------------------------------- | ---------------------- | -------------------------------------------------------- |
| `GET /api/trees/:treeId/history`                               | viewer                 | The tree's history (#195)                                |
| `GET /api/trees/:treeId/history/:entryId`                      | viewer                 | One entry and its copies (#195, #196)                    |
| `GET /api/trees/:treeId/{people,families,sources}/:id/history` | viewer                 | One record's history (#196)                              |
| `DELETE` on the same address                                   | owner                  | Removes the record's copies (#211)                       |
| `POST /api/trees/:treeId/changes`                              | editor                 | Gains `about`, for merges, undo and restore (#198, #201) |
| `POST /api/trees/:treeId/clones`                               | viewer who owns a tree | Starts a clone into a new tree (#199)                    |
| `GET /api/trees/:treeId/clones/:id`                            | owner of the new tree  | A clone's state (#199)                                   |
| `GET /api/trees/:treeId/duplicates`                            | editor                 | Likely and possible duplicate pairs (#201)               |
| `POST /api/trees/:treeId/distinct-people`                      | editor                 | Marks two people as not the same (#201)                  |
| `POST /api/trees/:treeId/imports`                              | owner                  | Gains `merge` (#202)                                     |
| `GET /api/trees/:treeId/imports`                               | owner                  | The merged import under way, if any (#203)               |
| `POST /api/trees/:treeId/imports/:id/apply`                    | owner                  | Applies the reviewed matches (#202)                      |
| `POST /api/trees/:treeId/imports/:id/rematch`                  | owner                  | Matches the stored file again (#202)                     |

Each is tested for every role and for another tree's data, as ADR 0009 requires.

### Infrastructure

- **The table** turns on streams with old and new images.
- **A history function** (Node.js 24, arm64, as the others) has its own role inside the environment's permissions boundary. Its role can read the stream, query, get, put and condition-check in the table, and send to its failure queue. Its event source mapping filters to people, families, sources and media, takes batches of up to 100 after waiting a second at most, retries from the first failed record up to 5 times, splits a failing batch, and sends what still fails to an SQS queue.
- **The bootstrap stack** (ADR 0004), applied by hand, lets the boundary read the environment's table streams, and lets each deploy role manage event source mappings for its own functions only.
- **The import function becomes the job function for writing records.** S3 still starts it for uploads, and the API now also invokes it for applying a merged import and for clones. The API's role may invoke it. Both roles gain the `proposals/` prefix in the transfers bucket: the API checks the owner's choices against the proposal and saves them there.
- **The transfers bucket** has a lifecycle rule for each prefix: `imports/` and `exports/` go after a day and `proposals/` after 7. One rule for the whole bucket would win over a longer one. Its CORS rules also let the site read a proposal with its link.
- **The clear function** also deletes `DISTINCT#` items in a clear, and the history partition in a tree deletion.
- **Running job kinds** gain `clone`. The `applying` step of a merged import holds the tree as an `import`.

### Cost

- Lambda reads from a DynamoDB stream at no charge, and its filters drop other records free. The history function runs once per batch of edits, which is a few hundred times a month at family scale, well inside Lambda's free tier. Each copy is a transactional write, twice a plain write's cost: a fraction of a cent a month on demand. A clear sends its deletions through too, about one invocation per 100 records, each reading the history once.
- Entries are a few hundred bytes, and copies a few kilobytes compressed. A merged import of a 5,000-person file writes a few thousand copies, a fraction of a cent on demand.
- Proposals sit in S3 for at most a week. The failure queue is empty unless something breaks.
- Clones double a tree's storage, which is still pennies.

All of this stays within the $1–3 a month estimate (ADR 0001).

### Logging and privacy

- **Entries hold IDs and counts.** Copies and proposals hold family data, in the same table and bucket as the records and exports, encrypted at rest. None of it is ever logged.
- **The history function and jobs log** only IDs, counts and error types.
- **The privacy page** says:
  - the app records who changed what and who downloaded the tree;
  - members see each other's display names in the history;
  - history is kept until the tree is deleted, with what each record held before and after;
  - a request to remove details covers the tree's history too: owners can remove one record's copies (#211);
  - leaving a tree or deleting your account turns your entries into "A former member".

## Consequences

- Members can see who changed what, and undo mistakes, without point-in-time recovery, for everything except imports and clears.
- A changes request holds one item fewer: 99 transaction items besides its entry.
- History begins with #195. Copies can be missing for a batch that failed past its retries; the entry still says who and when.
- Members of a tree see each other's display names, which only their owners saw before.
- The import function now has three jobs (import, merged import and clone) and two ways to start.
- A merged import that fails partway leaves part of the file written, and a merged import can't be undone as a whole.
- Matching leans towards English names: Soundex and the nickname list. It can be tuned later without changing the bands.
- The duplicates page may need to become a background job for very large trees.
- A clone is a separate tree: changes to one don't reach the other, except by downloading and merging.
- Editing sources and citations, a data check, download options and a places list are left for later (roadmap).
