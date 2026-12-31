# Roadmap

Each milestone ends with something working and is delivered as small pull requests.

## Scope of the first release

- GEDCOM import, and starting a tree from scratch by hand.
- Browsing: tree view, person pages and search. Basic editing for owners and editors.
- Invitation-only sign-in with an emailed code, a passkey or Google.
- One tree, with every record and permission tied to a tree ID so more trees can be added later.
- Signed-in relatives see everything in the tree. Nothing is visible without signing in.

**Not in the first release:** photo and document uploads, merging an import into existing data, duplicate detection, sign-up for new trees, change history, maps, DNA. Milestone 8 adds merging, duplicates and history, and Milestone 9 photos and documents.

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
- [x] Deploy workflow: merging to `main` runs CI, then deploys dev and runs smoke tests; prod waits for approval and gets the same build.
- [x] Public home and privacy pages, so the Google consent screen can be published.

### 2. Family data core (done)

Pure TypeScript, test-first, with no AWS code or UI. Done when the owner's real file parses locally with an understood report, and the synthetic files survive export and re-import.

- [x] Synthetic sample family in `fixtures/synthetic/`, covering half-siblings, remarriage, adoption, step-children, cousins who married and every date form (#35)
- [x] Read a GEDCOM 5.5.1 or 7.0 file into records: encodings, line endings, continuation lines, problems with line numbers (#36)
- [x] `pnpm gedcom-report`: check a real file locally, printing counts and problem codes but never its contents (#37)
- [x] Genealogical dates: read, sort, display and write (#38)
- [x] Data model for people, families and sources, and ADR 0008 (#39)
- [x] Import people and families from GEDCOM (#40)
- [x] Import sources, notes and everything else, with an import report (#41)
- [x] Export as GEDCOM 5.5.1, with a round-trip test (#42)
- [x] Family graph: relatives, ancestors and descendants (#43)
- [x] Relationship finder in plain English (#44)

Not supported: files in the old ANSEL encoding, which are refused with a clear error.

### 3. API and import (done)

Done when the synthetic sample can be imported into dev, browsed through the API, edited with conflicts detected, exported and cleared. The design is in ADR 0009.

- [x] API design: routes, errors, versions and the import flow, ADR 0009 (#55)
- [x] Local API server and DynamoDB Local integration tests (#56)
- [x] Store people, families and sources in DynamoDB (#57)
- [x] Tree graph endpoint, with the tree version as ETag (#58)
- [x] Read a person, family or source (#59)
- [x] Edit people, families and sources, with conflict checks (#60)
- [x] Upload bucket and import jobs (#61)
- [x] Background GEDCOM import into an empty tree, with counts and warnings (#62)
- [x] Clear a tree, for the owner only (#63)
- [x] Download the tree as GEDCOM, which doubles as a long-term backup (#64)
- [x] Owner page to import, export and clear the tree (#65)

Testing in dev with 10,000 people led to two changes: the API function has 1024 MB so exports finish in time (#76), and clearing runs in its own background function, as one tree's partition takes about 1,000 writes a second (#77).

Member management moves to Milestone 5, with the invitation screens.

### 4. Browsing and editing (done)

Done when members can explore the tree on a phone or a computer, and owners and editors can start a tree from scratch and add or edit people and relationships. Every screen is tested end to end at phone and desktop sizes. The design is in ADR 0010.

- [x] Web app structure: routes, data loading, tree view rendering, forms and accessibility rules, ADR 0010 (#80)
- [x] App shell with routes and a tree layout (#81)
- [x] Look and feel: colours, type and shared components, with dark mode (#97)
- [x] Playwright end-to-end tests in CI at phone and desktop sizes (#82)
- [x] Home person and "This is me" (#83)
- [x] Tree view layout: 3 generations up and 2 down, with partners and missing parents (#84)
- [x] Tree view screen: recenter, pan, zoom and keyboard access (#85)
- [x] Person page with a timeline, family links and sources (#86)
- [x] Search by name, ignoring accents and narrowing by year (#87)
- [x] Relationship finder in plain English (#88)
- [x] Start from scratch with the first person (#89)
- [x] Create and delete trees from the web app (#109)
- [x] Edit or delete a person, with conflict checks (#90)
- [x] Add a parent, partner, child or sibling (#91)
- [x] Link and unlink relatives, and set each child's relationship to each parent (#92)
- [x] Print the tree view or save it as an image (#93)

Editing sources and citations comes after this milestone. Change history and photos come later, and member management is in Milestone 5.

### 5. Launch to relatives (done)

Done when owners manage their members in the app, the system admin looks after accounts and trees without seeing family data, a restore from backup has been tested, the security review's findings are dealt with, and the first relatives have been invited. The design is in ADR 0012.

- [x] Members, invitations and the system admin, ADR 0012 (#116)
- [x] Members API: list, change role, remove and leave (#117)
- [x] Invitations API: invite by email, resend, and the invitation email (#118)
- [x] Members page: invite, change roles, remove and leave (#119)
- [x] Rename a tree (#120)
- [x] Delete my account (#121)
- [x] System admin role (#122)
- [x] Admin API: users, trees, creating a tree for a new owner, and managing members (#123)
- [x] Admin API: turn sign-in off, delete users and delete trees (#124)
- [x] Admin pages (#125)
- [x] Getting-started help page (#126)
- [x] Tested restore from backup (#127)
- [x] Security review before launch (#128)
- [x] Draw children from their parents' couple, after the first relatives' feedback (#154)
- [x] Launch checklist: open prod to relatives (#129)

Error alarms are left out for now; the monthly budget alerts stay, and the security review checks what's watched.

Prod is open, and the first relatives are using it. Their feedback led to Milestone 6. Inviting everyone else waits for more work.

### 6. Tree views (done)

Done when members can switch between the whole family around a person and the hourglass, the tree opens on the whole family, members can show fewer generations as well as more, and the tree uses the whole window. The first relatives asked for brothers and sisters, aunts and uncles, and cousins, which the hourglass leaves out. The design is in ADR 0013.

- [x] Tree views, ADR 0013 (#155)
- [x] View switcher (#156)
- [x] Tree options: fewer generations, and an options panel (#160)
- [x] Use the whole window for the tree (#161)
- [x] Keep page bodies to a reading column, and fit the tree page on one screen (#164)
- [x] Whole family layout (#157)
- [x] Whole family drawing (#158)

### 7. UI polish (done)

Done when the person page is easier to read and use, the header's menus are sorted by what they're for, and the app has its own logo, pictures and styled sign-in pages, before more relatives are invited. The logo is an oak, with an acorn for adding people; the source drawings are in `branding/`.

- [x] Logo, favicon and loading animations (#178)
- [x] Edit form: line up the date and place boxes (#174)
- [x] Family section: partners with their children, and adding relatives in place (#175)
- [x] Person page actions: a main row and a More menu (#176)
- [x] Life events as a timeline (#177)
- [x] Display name on your account (#171)
- [x] Header: profile, Tree and Admin menus (#172)
- [x] Public About page (#179)
- [x] Style the Cognito sign-in pages to match the app (#180)
- [x] Illustrations for sign-in, empty pages, Page not found and help (#181)

### 8. Data management (done)

Done when every member can download the tree, the app records who changed what and can put it back, members can clone a tree, duplicate people can be found and merged, and a GEDCOM file can be imported into a tree that already has people, merging the records that match after the owner has reviewed them. The design is in ADR 0014.

- [x] Data management, ADR 0014 (#192)
- [x] Download the tree for every member (#193)
- [x] Permanent record IDs in GEDCOM files (#194)
- [x] Record who changed what, and when (#195)
- [x] Keep the old and new copy of each changed record (#196)
- [x] Record home person, rename, member changes, imports, clears and downloads in the history (#209)
- [x] History pages: recent changes and what each change did (#197)
- [x] A person's history page (#214)
- [x] Undo a change or restore an earlier version (#198)
- [x] Remove one record's history on request (#211)
- [x] Clone a tree: API and background job (#199)
- [x] Clone this tree in the web app (#219)
- [x] Find likely duplicate people (#200)
- [x] Merge two people, and a Possible duplicates page (#201)
- [x] Import into a tree with data: matching and merging (#202)
- [x] Save a large merged import's history quickly (#227)
- [x] Review a merged import before applying it (#203)
- [x] Let the clear function write its history entry (#230)

### 9. Photos and documents

Done when owners and editors can add photos and PDFs to people, families and sources, every member can see them, and a person's main photo shows in the tree. The design is in ADR 0015.

- [x] Photos and documents, ADR 0015 (#232)
- [x] Photo and document records, and what links to them (#233)
- [x] Permanent private storage for photos and documents (#234)
- [x] API to upload, check and view files (#235)
- [x] Clearing, deleting, cloning and merging handle files (#236)
- [x] Prepare photos in the browser: remove location, make small versions (#237)
- [ ] Try preparing photos on a real Android phone (#250)
- [ ] Photos and documents on the person page (#238)
- [ ] A page for one photo or document (#239)
- [ ] Choose a person's main photo (#240)
- [ ] Main photos in the tree, in print and in the saved image (#241)
- [ ] All of a tree's photos, and photos of families and sources (#242)
- [ ] Photos in the history: what changed, undo and restore (#243)
- [ ] Photos in GEDCOM files, and on the help and privacy pages (#244)

**Likely next:**

- editing sources and citations;
- a data check for impossible facts, such as a birth after a death;
- download options: leave out living people, or download one branch;
- a places list that renames a place everywhere;
- a ZIP download of the tree with its photos and documents;
- suggested edits from relatives.
