# 0010. Web app structure

- Status: Accepted
- Date: 2026-12-26

## Context

Milestone 4 turns the web app from a sign-in page and an owner page into the place where relatives explore and edit the tree: a tree view, person pages, search, a relationship finder and forms (#81 to #93). Until now `App.tsx` has checked addresses by hand and each component has fetched its own data, which won't stretch to a dozen screens that share one tree.

What shapes it:

- Most visitors will be on phones, and some won't use a mouse or will use a screen reader.
- The browser holds the whole tree as a compact graph and works from it (ADR 0002). The graph's ETag is the tree's version, which member and settings changes don't affect (ADR 0009).
- All edits go through one atomic `changes` endpoint, with record versions and 409 conflicts (ADR 0009).
- The repository is public and the content security policy is strict: `script-src 'self'` and `style-src 'self'`.
- Family data stays out of the browser's disk: API responses are `no-store` and sign-in state lives in sessionStorage (ADR 0003, ADR 0009).

## Decision

### Routes and addresses

[TanStack Router](https://tanstack.com/router), with routes defined in code rather than generated from files, since there are only a few. Search parameters are validated with Zod, so a mistyped or old address falls back to defaults instead of breaking a page.

| Address                                 | Page                                         | Issue |
| --------------------------------------- | -------------------------------------------- | ----- |
| `/`                                     | Your trees; straight to the tree if only one | #81   |
| `/trees/<treeId>?person=<id>&up=&down=` | Tree view, centered on a person              | #85   |
| `/trees/<treeId>/people/<id>`           | Person page                                  | #86   |
| `/trees/<treeId>/people/<id>/edit`      | Edit a person                                | #90   |
| `/trees/<treeId>/people/new?…`          | Add the first person, or a relative          | #89   |
| `/trees/new`                            | Create a tree                                | #109  |
| `/trees/<treeId>/relationship?a=&b=`    | Relationship finder                          | #88   |
| `/trees/<treeId>/manage`                | Owner page: rename, import, clear, delete    | #65   |
| `/trees/<treeId>/members`               | Members: invite, roles, remove (owners)      | #119  |
| `/trees/<treeId>/download`              | Download as GEDCOM, for every member         | #193  |
| `/account`                              | Your account: delete my account              | #121  |
| `/admin`                                | Admin: goes to Users (#172)                  | #122  |
| `/admin/users`, `/admin/users/<userId>` | Admin: accounts, sign-in and deleting        | #125  |
| `/admin/trees`, `/admin/trees/<treeId>` | Admin: trees, their members and deleting     | #125  |
| `/admin/trees/new`                      | Admin: a tree for someone, invited as owner  | #125  |
| `/privacy`, `/auth/callback`            | Public pages, as now                         |       |
| `/goodbye`                              | Public: after deleting an account            | #121  |
| `/help`                                 | Public: getting started, for new members     | #126  |
| `/about`                                | Public: who built the site and why           | #179  |

- Addresses hold only IDs, never names, so a shared link says nothing to someone who isn't a member. The API refuses them anyway.
- Every page except the public ones waits for sign-in first. The tree layout (#81) loads the tree list and graph, and shows the header: the tree's name, search, then up to three menus (#172). The footer links to About, Help and Privacy.
  - **Tree**, inside a tree: Your trees when there are several, Manage this tree and Members for owners, Download as GEDCOM for every member (#193, ADR 0014), Create a tree for anyone who owns one, and Leave this tree for every member.
  - **Admin**, for the site's admin (#122): Users, Trees and Create a tree for someone. `/admin` itself has no page and goes to Users. On a phone the Admin button is hidden and the same links sit in a group at the top of the profile menu, so the header keeps room for search.
  - **The profile button**, on every signed-in page: a round button with the person's initials, from their display name (#171), or the first letter of their email, or a person icon. Its name is "Your account"; the initials are hidden from screen readers. It opens Signed in as, Your account (#121), Add a passkey, Help (#126), About (#179) and Sign out.
  - Each is a `MenuButton`, below. The brand shrinks before any button does.
- **The About page** (#179) names who built the site. The name is a deployment setting, `creator_name` in Terraform from the `CREATOR_NAME` repository variable, written into `config.json` with the site name and contact address, so the public code names no one and another family's copy shows its own builder. Builds without it fail. It links to the public source code.
- Page titles name the page and the site, such as "Person · Site", **not the person**: browser history is kept on disk, and the reason for `no-store` applies to it too.
- Moving between pages puts focus on the new page's heading and announces it.

### Data

[TanStack Query](https://tanstack.com/query) holds what the API returns, in memory only. Nothing is saved to localStorage, IndexedDB or a service worker, and signing out empties the cache.

| Query                  | Source                            | Kept fresh by                                                    |
| ---------------------- | --------------------------------- | ---------------------------------------------------------------- |
| `me`                   | `GET /api/me`                     | Updated from the answer when home person or "This is me" changes |
| `graph`, per tree      | `GET /graph` with `If-None-Match` | Checked on returning to the tab, and after every edit            |
| Person, family, source | `GET /people/:id` and so on       | Keyed by the graph's tree version, so an edit fetches them again |
| Source list, per tree  | `GET /sources`                    | For choosing a source in forms                                   |

- **The graph** is checked with `If-None-Match`, and a 304 keeps the copy in memory. After an edit, the app fetches it again rather than patching its copy: one download of a few hundred KB compressed, in exchange for one source of truth. If that turns out slow on phones, the app can patch its copy when the change's `treeVersion` is exactly one more than its own.
- **Derived structures** are built once per graph version and shared by every page: the family graph from `packages/domain` (`buildFamilyGraph`), which the tree view and the relationship finder use, and the search index (#87). If building them takes more than about 100 ms on a mid-range phone with 10,000 people, they move to a web worker.
- **Search** (#87) runs in the browser on the graph, with no requests and no search library or service. `indexPeople` in `packages/domain` keeps each person's name words (lower case, without accents or apostrophes), the years they may have been alive and a hint (their parents, or else partners). Each query word must match the start of a word, in any order; a four-digit year narrows to people alive around then. A search of 10,000 people takes a few milliseconds. To allow for approximate dates, each birth and death in the graph says how its year is qualified (`about`, `before`, `after` or `between`, with an `endYear`).
- **The header search** follows the ARIA combobox pattern, with the first match selected as you type. On a phone it fills the screen. Its list and keyboard handling are a hook that other forms reuse to choose a person (#88).
- **The relationship finder** (#88) uses `findRelationships` from `packages/domain` on the shared family graph, and names both people in the address (`?a=&b=`), so a result can be shared. The first person defaults to your own person, then the home person, and a default is written into the address. It shows up to 10 relationships, closest first, each as a sentence ("Moss is Hazel's first cousin") with its path as links. **People connected only through partners and their families are shown as related by marriage, with the path;** only people with no connection at all get the "aren't related" message.
- **Person pages** (#86) show the name, life years, buttons and family links from the graph at once. In the Family section each partner has a row, with the year they married once their family has loaded, and their children are indented beneath them (#175). Life events are a timeline: each date in a narrow column on the left, or above the event on a phone, with the event, place, partner and age beside it. The heading comes before the date in reading order, so moving by headings reads each event's date next; undated events come last and say "Date not recorded" (#177). Then they fetch the full person for names, events, facts, notes and citations; the families the person is a partner in, for marriages and divorces; and each source cited, for its title, author and publication. A person cites a handful of sources, and each record stays cached for other pages until the tree version changes, so this costs less than downloading every source's title. Raw GEDCOM is never shown.
- **Person page actions** (#176) are one short row, Show in tree, How are we related? and, for editors and owners, Edit, then a More button. More holds This is me or This isn't me, Make home person for owners, and for editors and owners Family links, Merge with… (#201) and, set apart at the end, Delete. "This is you" and "This is the tree's home person" show as lines under the name, with Undo beside the first straight after saying it; after a change focus moves to that line, or back to More when the line goes. More is a `MenuButton` (`apps/web/src/shell/MenuButton.tsx`), as the header's menus are (#172): a button and a list of ordinary buttons and links, the disclosure pattern rather than an ARIA menu. Choosing an item, Escape, a click outside and focus moving out close it, and Escape gives focus back to the button. It lines up with the button's start, or its end when it would run off the window.
- **Ages** on the timeline come from `ageAt` in `packages/domain`: exact when both dates pin it down, "about" for years alone, qualified dates or two calendars, and none for ranges, phrases or calendars whose years aren't ours. A christening or baptism stands in for a missing birth, approximately.

### Home person and "This is me"

- The tree's **home person** is `homePersonId` on its `META` item. Only the owner sets it.
- Each member's **own person** is `personId` on their member item. Each member sets their own. Two members may link the same person: it's a starting point for that member's views, not an identity or a permission, so nothing needs to be unique.
- **Neither is in the graph.** `GET /api/me` already reads each tree's `META` item and the caller's member item, so each tree in its answer gains `homePersonId` and `personId` when set. The graph's ETag stays the tree's version, and one member's link never shows up in another member's data.
- `PUT /api/trees/:treeId/home-person` (owner) and `PUT /api/trees/:treeId/my-person` (any member) take `{ "personId": "<id>" | null }`. They refuse a person who isn't in the tree with 400 `invalid_reference`, and answer 409 while an import or clear runs, like other writes. They don't change the tree version.
- Deleting a person removes them as home person and from every member's link in the same transaction, or moves both to the person they were merged into (ADR 0014); clearing the tree removes all of them. A link to someone the graph doesn't hold is treated as unset, so a race between setting and deleting can't break a page.
- Pages that start from a person use the address first, then your own person, then the home person, then the first person in the graph.

### Tree view

- **Our own layout, as pure functions** (#84), not `d3-hierarchy`, which the project's first plan named. An hourglass of ancestors and descendants, with partners beside each person, several partner families, children in more than one family, and cousins who married, isn't one hierarchy. Pure functions with no React or DOM can be tested on their own, as the domain code is. They return boxes and connectors with positions. Several partners are ordered by marriage year, then file order, so the graph gives each family its marriage `year` and lists families in file order (by the number in their GEDCOM ID, then those added since).
- **Its size and controls** are in ADR 0013: the tree fills the window (#161, #164), and its controls are in an Options panel (#160).
- **React draws it in SVG.** At 3 generations up and 2 down there are tens of boxes, or a few hundred with more generations, which SVG handles well and keeps sharp at any zoom.
- **[d3-zoom](https://d3js.org/d3-zoom) handles gestures only**: pinch, drag, wheel and double-tap, which are fiddly to get right on touch screens. It reports a transform; React applies it. On-screen buttons zoom and recenter too.
- **Keyboard:** the focused person's box is the one tab stop in the tree. Arrow keys move up to a parent, down to a child, and along the row to a partner, brother, sister or cousin, and Enter opens the person page. A visually hidden outline of the people shown, as nested lists, gives screen readers the same information.
- Boxes show the display name and life years from the graph. Adopted, step and foster links are drawn with dashed or dotted lines **and** labelled, not told apart by colour alone.
- **Lines follow the couple** (#154), after the first relatives found the earlier lines confusing: each child had a line to each parent's box, so children of different partners all started from the same person. Now partners are joined by a line, and one line drops from the middle of it to a bar over that couple's children, each of whom hangs from the bar. The layout gives one connector for each family: its parents, where the line drops, and each child's link to each parent.
  - Someone with two partners sits between them: the first, by marriage year and then file order, on the left, and the second on the right. Each couple's children sit on that couple's side. Further partners go on to the right, joined by lines below the boxes between, each at its own depth.
  - Lines from different families may cross, but never run along the same stretch, so following a child's line up leads to one couple. The layout tests check this on generated trees.
  - Children with only this person recorded as a parent hang from the person's own box. Placeholders for parents who aren't recorded are joined like parents.
  - A child's own line shows their link. When it differs between the two parents, such as birth to one and adopted by the other, the label names the parent: "adopted by" and their name, cut short to fit.
- **It opens on** the person in the address, then the member's own person ("This is me"), then the tree's home person, then the first person in the graph (#85). It opens, and the Center button returns, at the usual size with that person in the middle, so boxes stay readable on a phone; dragging, pinching and the zoom buttons show more. Tapping someone pushes a new address, so Back undoes it, and they glide to the middle unless the device asks for reduced motion. Stepping generations in the Options panel (ADR 0013, #160) replaces the address instead, so Back leaves the tree rather than undoing each step.
- **Names and life years wrap** onto up to two lines each, and only what doesn't fit is cut with "…". A box's visible text then matches its accessible name (WCAG 2.5.3, which axe checks in the end-to-end tests).
- **The drawing and d3 are their own chunk** (about 22 KB gzipped), fetched while the graph loads, so other pages don't download them.
- **Printing and saving as an image** (#93) share one picture of the tree. It has the same boxes and lines as the screen, drawn from the same geometry in `drawing.ts`, black on white. Colours and a system font stack are written on each element instead of the app's classes, so a saved file looks the same on its own. It has no controls: placeholders say "Not recorded", even for editors.
  - It shows the whole tree as set up (the person in the center and the generations shown), not cropped to where the view has been dragged, which would cut boxes in half.
  - The picture waits, hidden, at the end of the page's body, outside the app, and only while the tree is open. A print style sheet then shows it alone, scaled to fit the page, in light mode on a device set to dark. Other pages print as they are.
  - "Save as image" downloads the same picture as `family-tree.svg`. The name names no one, because browsers keep a list of downloads on disk. A Print button, in the Options panel (ADR 0013), opens the browser's print dialog, which is hard to find on a phone. PNG, PDF and whole-tree wall charts are left out.

### Forms

- **Plain React state** with a reducer per form; no form library. The forms are few, and the person form's nested lists of names and events are easier to follow in a reducer.
- **Validation uses the schemas in `packages/domain`**, the same ones the API checks. Zod issue paths map to fields, and errors sit next to their fields, linked with `aria-describedby`, with a summary at the top that takes focus when saving fails.
- **Whole records go back.** An edit form loads the full record and sends back everything it doesn't show, including `gedcomId`, citations and raw GEDCOM, unchanged (ADR 0009). Tests check this for every form.
- **Each save is one `changes` request.** Functions that build the list of changes for adding, linking and unlinking relatives are pure and live in `packages/domain`, tested first.
- **On a 409 `conflict`**, the form says someone else changed or deleted the record, loads the latest copy, and keeps what the editor typed alongside it so nothing is lost. On `import_in_progress` or `clear_in_progress` it explains that the tree is busy and keeps the form as it was.
  - When editing a person (#90), the latest copy is shown in brief below the form, and saving again sends the editor's names, sex, events and notes at the latest version, on top of the rest of that version: the editor's text replaces theirs. There is no merging. If the person was deleted, saving is turned off.
- **Controls follow the role**: viewers see no edit buttons, editors see editing, and owners also see Manage and Make home person. The API's role checks remain the guard.
- Forms are full pages, on phones and computers alike. Native `<dialog>` is used only for confirmations, such as deleting a person, removing a member or leaving a tree.
- **One person form** (#89), shared by adding the first person, adding relatives (#91) and editing (#90): every part and kind of name, with "Add another name"; sex, defaulting to "Not known"; and birth and death, each with a date and a place. A birth or death is saved when either is filled in, and extra names left blank are dropped. The first name needs a given name, surname or nickname, as the schema says. A field's error goes once the field is changed, and the summary with it.
- **Editing a person** (#90) fills the same form from their whole record, which it loads once so a change to the tree can't reset it. The form adds "Other events" (kind, a name for a custom one, date and place) and "Notes", on the add form too. The first birth and first death fill Birth and Death; every other event is an other event.
  - Each name, event and note in the form remembers the item it came from. Saving starts from that item and changes only the fields that were changed, so citations, notes on names and events, coordinates, raw GEDCOM, attributes and the order of events are kept exactly. Saving an unchanged form gives back the same record. A changed place keeps only its name, since the old coordinates were for the old place.
  - A birth or death from the record is kept while it has more than its kind, such as citations, and dropped once nothing is left. A new birth goes first, new other events and a new death last.
  - Sources, attributes and the other event fields (description, cause, age) aren't editable yet; they are carried through unchanged.
  - After saving, the page refetches the graph and opens the person's page with "Your changes are saved."
- **Deleting a person** (#90) is a native `<dialog>` from the More menu on their page, for editors and owners. It lists what else changes, worked out from the graph by `personDeletionEffects` in `packages/domain`, as the API does it: the families they leave and who stays in each, a family left empty being deleted, and the home person and "This is me" links that go. Other members' links can't be seen in the browser, so the dialog always says they go. Confirming deletes the person at the version loaded, opens the tree with a notice, then refetches the graph.
- **Adding a relative** (#91) uses the same page as adding a person, with the person and the kind of relative in the address: `/people/new?of=<id>&as=parent|partner|child|sibling`, and `&family=<id>` when the tree view or the person page says which family. Editors and owners reach it from the Family section of a person's page, where each add link sits where the new relative would appear: Add a parent under Parents, "Add a child with <partner>" under each partner (choosing that family), Add a partner and "Add a child with someone else" after the partners, and Add a brother or sister under Siblings (#175). Every part of the section shows for them, even with no one in it yet. They also reach it from a "Not recorded" placeholder in the tree view, which for them is a button reached with the arrow keys like any box. For viewers placeholders stay pictures.
  - `relativeOptions` in `packages/domain` lists where the new person can go, the usual place first, and the page asks "Where they go" when there is more than one. A parent joins the parents' family beside the one parent recorded, or starts a family of their own. A partner becomes the other parent in a family with no other parent, or starts a family with no children. A child goes into the family with a chosen partner, or with no other parent recorded. A brother or sister goes into the parents' family, or another family of one parent as a half brother or sister; someone with no parents recorded gets a family with no parents.
  - `addRelativeChanges` builds one request: the new person, and the family joined (its whole record, freshly loaded, at its version) or started. A new child goes last in the family. New links are by birth; choosing adopted or step comes with editing families.
  - If someone else changed the family first, or it filled up meanwhile, nothing is saved: the page says so, refreshes the places on offer and keeps the form. After saving, the tree opens on the new relative, as after adding the first person.
- **Family links** (#92) is a page for each person, `/trees/<treeId>/people/<id>/family`, loaded only when opened and linked from their page for editors and owners. Each action on it is one request, with the family loaded fresh first and the graph fetched again after. A conflict or a family that no longer fits says someone else changed it and refreshes the page; a busy tree is explained as elsewhere.
  - **Linking someone already in the tree**: choose how they're related and the person, with the search box, then where they go when there's a choice. `linkOptions` in `packages/domain` offers the places a new relative could go, less the families they're in already, and nothing when they're the same person or already that relative. `linkProblem` refuses a link that would make someone their own ancestor: only the family joined or started changes, so it checks whether any of its partners would descend from any of its children.
  - **How each child relates to each parent**: each family the person is in has a card with a choice for every child and parent pair involving them ("Hazel is Oak's adopted child"), from all six relationships the data allows. A card's choices are saved together as one change. Birth, the default, is stored by leaving the entry out.
  - **Removing a link** takes someone out of a family, as a partner or a child, after a native `<dialog>` says what changes. A partner's place in the children's relationships goes too. A family left with fewer than two people links no one, so it's removed, with any events or notes on it.
- **Dates are typed as people write them.** `parseTypedDate` in `packages/domain` reads what GEDCOM's syntax allows, as `parseDate` does, plus everyday spellings: c., ca. and circa, the month before the day ("March 12, 1850"), ordinals, Sept, and year-month-day. Numeric dates such as 3/12/1850 are not guessed, because day and month order is ambiguous. Below each date field the form gives an example, then reads the date back ("Reads as: about 1850"). Hints go below their box, so a date and a place side by side start level (#174); errors stay above, as on every field. A date it can't read is kept as written, and says so; a date that can't exist, such as 31 February, stops the save. GEDCOM import still uses `parseDate`.
- **New records get their IDs in the browser**, once per form, so trying again after a failure can't add the same person twice. After saving, the page refetches the graph, then opens the tree on the new person, with a notice carried in the history entry's state rather than the address. The notice offers "This is me", since the first person added is often the editor.
- **An empty tree** offers owners and editors "Add the first person", and owners also "Import a GEDCOM file".

### Look and accessibility

The aim is WCAG 2.2 level AA.

- **Phone first**: every page works at 360 pixels wide with no sideways scrolling, except inside the tree view's drawing.
- **Touch targets** are at least 44 by 44 pixels.
- **Keyboard**: everything works with it, with a visible focus ring and no keyboard traps.
- **Text** meets AA contrast, and nothing relies on colour alone.
- **Labels**: every control has a visible label or an accessible name, and the search box follows the ARIA combobox pattern.
- **Motion**: animation, such as recentering the tree, is skipped when the system asks for reduced motion.
- **Loading and errors** are announced through a live region.
- English only, with dates shown as written or as `packages/domain` formats them.

### Look

The owner chose a look called Grove (#97): soft greens, the Figtree typeface, rounded corners, and a green header bar. Dark mode follows the phone or computer's own setting.

- **Colours have names, defined once** in `apps/web/src/index.css` as Tailwind theme colours: `page`, `surface`, `ink`, `quiet`, `line`, `accent` and `on-accent`, `highlight`, `focus`, `header` and `on-header`, `mark-on-header` for the logo, `warning`, `error` and `danger`, each with an `on-` colour for its text. Components use only these, such as `bg-surface` or `text-quiet`. Tailwind's own palette is switched off, and a test fails on any of its colour classes in a component.
- **Dark mode gives the same names other values**, so components need no `dark:` classes. Form controls and scrollbars follow it too, as does the phone's address bar.
- **Contrast is tested**: `theme.test.ts` checks every pair of colours the components use, in both modes, at 4.5:1 for text and 3:1 for focus rings and the logo. Buttons in dark mode have dark text on a lighter green, because white on it would fail.
- **Figtree is served by the site itself**, from the `@fontsource-variable/figtree` package, as the content security policy allows. Browsers download only the character sets a page needs: about 20 KB for English text.
- **Shapes**: cards and boxes have 16-pixel corners, fields 12, and buttons are fully rounded. Body text is 16 pixels.
- **Shared pieces** in `ui.tsx` carry the look: `Button` (primary, secondary and danger), `Alert`, `Status` for messages such as "Your changes are saved.", and the `LINK`, `FIELD`, `LABEL` and `CARD` styles. `PersonBox` draws a person in the tree view. New pages build from these rather than choosing their own colours.
- **Focus rings** use `focus`, or `on-header` inside the header, where the green ring wouldn't show.

### Logo and loaders

The logo is an oak, with an acorn as its companion (#178). The owner chose them from design sheets made with Claude; the drawings are SVG files in `branding/`, the source for everything below.

- **The app draws the same shapes** from `apps/web/src/brand/shapes.ts`, and a test fails if they drift from `branding/`. `OakMark` and `AcornMark` take the colour of the text around them and are hidden from screen readers. Below 60 pixels they use a simpler cut, as the detail would blur.
- **The header** shows the oak before the tree's or the site's name, inside the same link, so the link keeps its name.
- **The acorn** sits beside links that add someone or start a tree.
- **Waits show a loader**: `Loading`, a rocking acorn, for ordinary waits such as loading a page, and `LongWait`, an acorn that grows into an oak, for the jobs that can take a minute or two: uploading and importing a GEDCOM file, clearing or deleting a tree, and preparing an export. Each keeps its words on screen and is a live region, as before. A test fails if a wait is shown as a bare `Status`.
- **Their animations are in `index.css`**, not in the pictures, as the content security policy allows styles only from the site's own files. With reduced motion asked for they stop altogether: the long loader then shows a still oak with an acorn beside it.
- **Icons**: `public/favicon.svg` is the small oak, green in light mode and lighter green in dark mode. For browsers without SVG favicons and for iPhone home screens, `scripts/make-icons.ts` draws `favicon-32.png` and a 180-pixel `apple-touch-icon.png` with a green ground. Run it again only when the logo changes.
- **The `branding/` files carry a signed provenance record** (C2PA) saying Claude made them. It holds no personal data, but it is most of each file's size, so copies the app serves leave it out.

### Illustrations

The pages that are mostly empty, and the help page, have flat pictures in layered greens, built from the logo's oak, acorn and sprout (#181). The owner chose this style, "Grove", from a board of three made with Claude.

- **Decoration**, hidden from screen readers (`apps/web/src/brand/Pictures.tsx`):
  - the sign-in page: oaks on a hill, above the site's name;
  - Your trees, when you're in none (the admin too): an acorn and a sprout;
  - an empty tree: a sprout in front of a faint oak, for every role;
  - Page not found: a signpost.
- **Help pictures** carry meaning, so each is a picture with a short description (`apps/web/src/help/HelpPictures.tsx`). They're drawings of the app's own screens, not screenshots: grey bars stand where words would be, so no names or dates appear, and they stay right in dark mode. They show tapping a box to center the tree and the "N more" tag, the Options panel, and the add links in a person's Family section. Keep them true when those screens change.
- **Colours are theme colours**: the accent and highlight, plus three greens kept for the pictures, `art-mid`, `art-pale` and `art-faint`, each with a dark-mode value. The pictures use them as classes, as the content security policy allows no `<style>` elements, and a test fails on any other colour in them.
- **They draw the logo's shapes** from `shapes.ts`, so a redrawn oak changes them too, and shrink to fit: the welcome picture keeps Sign in above the fold on a phone.

### Code layout

Pages and components are grouped by feature under `apps/web/src`, such as `tree/`, `people/`, `search/`, `relationship/`, `manage/`, `download/`, `members/` and `admin/`, each with its tests beside it. The owner page, the Members page, the download page, the editing forms and the admin pages are loaded only when opened, so a viewer's phone downloads only what browsing needs.

### Admin pages

The site admin's pages (#125, ADR 0012) sit under `/admin`, reached from the header's Admin menu (#172).

- **Only the admin finds them.** A small check in the main bundle shows anyone else "Page not found", as for any address that leads nowhere, and never loads the pages behind it. The API refuses them anyway.
- **Lists load every page as they open**, a request per 50 accounts or trees, then search in the browser, by any part of an email or a tree's name, ignoring case. At the site's size that's a handful of requests, and the API has no search. The search stays out of the address, since it may be part of an email.
- **Tab titles are "Users", "User", "Trees", "Tree"**, never an email or a tree's name, as for other pages.
- **A tree's page reuses the Members page's invite form and member list**, and the owner page's delete section, sending their requests through the admin's routes, without the rule that an owner keeps one tree. Members link to their accounts' pages.
- **An account's page** turns sign-in off after asking in a dialog, or on at once. Deleting lists the trees the account leaves, asks for the exact name of each tree deleted with it and for their email, in any case, or the user ID of an account without one. The last owner of a tree with other members gets links to those trees instead. The admin's own account shows neither.
- **Creating a tree** opens its page with a notice. If the invitation email fails, the tree stays and the page says to resend from its page.

### Security headers

CloudFront adds the same headers to every page and API response, from one response headers policy in `infra/modules/web`:

- **Content-Security-Policy**: scripts, styles, fonts and images come only from the site itself. Requests go only to the site, Cognito's token endpoint and the transfers bucket. No other site can frame the app.
- **Strict-Transport-Security** for two years, **X-Content-Type-Options: nosniff**, **X-Frame-Options: DENY** and **Referrer-Policy: strict-origin-when-cross-origin**.
- **Permissions-Policy** turns off browser features the app never uses, such as the camera, microphone, location, payments and USB (#146). Passkey permissions are left alone, since passkeys run on Cognito's pages.
- **Cross-Origin-Opener-Policy: same-origin** (#146). The app opens no pop-ups: sign-in moves the whole page to Cognito and back.

The smoke test after each deploy checks every one of them on the home page.

### Tests

- **Unit and component tests** run in Vitest with Testing Library and the fake API in `apps/web/src/testing`, as now. Routes are tested with the router's memory history.
- **Pure functions** for the tree layout, search and changes are written test-first, as the domain code is.
- **End to end** (#82): Playwright at a phone size and a desktop size, in Chromium, against the built web app, the local API server and DynamoDB Local. The phone runs in dark mode and the desktop in light, so axe checks both colour schemes on each page a scenario visits. Each Milestone 4 issue adds its own scenario. The local server stands in for the transfers bucket, checking presigned links as S3 does and running the import when a file arrives, so imports and exports run end to end without AWS.
- **Sign-in for end-to-end tests**: a build in Vite's `e2e` mode swaps the Cognito sign-in for a test one that picks a seeded user and sends the local server's `x-test-user` header. The choice is made on `import.meta.env.MODE`, which Vite replaces at build time, so a production build doesn't contain the test code at all, and the build fails if it finds the header's name in the output, as the API bundle check does.

## Consequences

- TanStack Router and Query, and d3-zoom, are new dependencies, adding tens of KB compressed to the first load (#81 measures it). Loading the owner page and forms only when opened makes up some of it.
- Every edit downloads the graph again. With 10,000 people that is a few hundred KB compressed for each save.
- The home person and "This is me" travel in `GET /api/me`, which every page already loads, rather than the graph, so caching the graph stays simple.
- Page titles and the browser's history don't say whose page it was, which makes history less useful on a computer the member doesn't share.
- Without a form library, the forms carry a little more code, kept small by sharing one person form.
- The layout is ours to maintain, but it is pure and tested, and does what a family tree needs.
