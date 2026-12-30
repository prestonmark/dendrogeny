# 0012. Members, invitations and the system admin

- Status: Accepted
- Date: 2026-12-27

## Context

Milestone 5 opens the site to relatives. Until now the `pnpm invite` script has stood in for invitations (ADR 0003), and nothing in the app lets an owner see who belongs to a tree, change a role or remove someone. Members can't leave a tree or delete their account except by email. The privacy page promises both.

The person who runs the site also needs to look after accounts across every tree: who has been invited, who belongs where, setting up a tree for a relative who has no account yet, and stopping or removing an account. Today that means the AWS console. Relatives were promised that only members of a tree see its family data, so that work mustn't give anyone a way into a tree's contents.

Access tokens carry the user ID but no email (ADR 0003). Any member may create a tree (ADR 0011), so whatever sends email for a tree's owner could be misused to send email to strangers.

## Decision

### Members

- **A member item gains** `email` (trimmed and lowercased, as Cognito holds it), `invitedAt`, `invitedBy` (a user ID) and, once they first sign in, `joinedAt`. The email is stored when someone is invited, by the API or by `pnpm invite`, so an owner's list of members doesn't need a Cognito call for each member.
- **Status:** a member is _invited_ until their first sign-in and _joined_ after it. `GET /api/me` records it: it sets `joinedAt` on each of the caller's member items that lacks it, with a condition so it's written once.
- **Routes**, all through the shared middleware:

  | Route                                                | Who        | What                                              |
  | ---------------------------------------------------- | ---------- | ------------------------------------------------- |
  | `GET /api/trees/:treeId/members`                     | owner      | Each member's user ID, email, role, status, dates |
  | `PUT /api/trees/:treeId/members/:userId/role`        | owner      | `{ role }`                                        |
  | `DELETE /api/trees/:treeId/members/:userId`          | owner      | Remove someone                                    |
  | `DELETE /api/trees/:treeId/membership`               | any member | Leave the tree                                    |
  | `POST /api/trees/:treeId/invitations`                | owner      | `{ email, role }`: invite                         |
  | `POST /api/trees/:treeId/members/:userId/invitation` | owner      | Send the invitation again                         |
  | `PUT /api/trees/:treeId/name`                        | owner      | `{ name }`: rename the tree                       |

- **A tree always keeps at least one owner.** Removing or demoting the last owner, or the last owner leaving, is refused with 409 `last_owner`. An owner can demote themselves while another owner remains.
- **Removing or leaving deletes the member item**, and with it their "This is me" link (ADR 0010). When the person then belongs to no tree at all, their Cognito user is deleted too, with its passkeys and linked Google identity, so nothing about them is kept. Removal is one DynamoDB transaction conditional on the owner count; the Cognito call comes after it, and a failed call leaves an account with no trees, which can sign in but sees nothing and which the admin can delete. An admin's account is never deleted this way (#143): the admin is in no tree by design, so before deleting, the API asks Cognito whether the person is in the admins group, keeps the account if so (logged as `admin_account_kept`), and keeps it too if it can't tell. The owner gets the same answer either way, so it doesn't say who the admin is. Whether someone is left in no tree is read from the members index, which is eventually consistent: someone added to another tree a moment before being removed could lose their account and keep that membership, which an owner or the admin can remove. That is accepted (#148): it exposes nothing.
- **Renaming a tree** uses the shared tree-name schema (ADR 0011). It changes only `META`'s name, not the tree version, so the graph's ETag stays valid. Like other writes it's refused with 409 while an import or clear holds the tree, because those jobs write `META` too. `PUT /api/trees/:treeId/name` answers with `{ treeId, name }`, and the owner page's first section, Tree name, uses it (#120); the header and tree list show the new name at once.
- Member changes don't change the tree version, as before (ADR 0009).

### Invitations

- **`POST /api/trees/:treeId/invitations`** with `{ email, role }`:
  1. finds the Cognito user by email, or creates one with `email_verified` set, no password and no Cognito message, as the script does (ADR 0003). The pool accepts an email in place of a username, so the lookup builds no filter from the address.
  2. in one transaction, adds the member item and counts the invitation against the day's limit
  3. sends the email through SES, from `noreply@` the environment's domain with the site's name as the sender's name
- The email is trimmed and lowercased; an address with a quote or over 254 characters is refused. The refusals below are checked before an account is created. If the day's limit is reached in a race after that, the account just created is deleted again.
- Inviting a current member is refused with 409 `already_member`. Inviting someone who already has an account adds them and sends the same email, which then says they've been added rather than invited.
- **If the email fails** after the member is written, the API answers 502 `email_failed` with the new member, and the owner can send it again.
- **Sending again** is for members who haven't joined (409 `already_joined` otherwise), and counts against the same limit. It goes to the address the member was invited at; for a member added before emails were kept, to their account's address, and 409 `no_account` when they have no account.
- **Limits:** at most **100 members per tree** (409 `member_limit`) and **20 invitation emails per tree per day** (429 `invitation_limit`). The day's count is an item, `TREE#<treeId>` / `INVITES#<date>` (the UTC date), that a condition keeps from passing 20 and that expires two days after the day's first email; a deleted tree's count is left to expire. The member limit is checked just before the write rather than within it, so two invitations at the same moment could take a tree to 101: it's there against misuse, and that's close enough. The 20-tree limit is checked the same way, so tree creations at the same moment could take an owner past 20, and so past 400 emails a day; that is accepted too (#147), since it needs a determined invited owner, and API throttling and the SES sending quota still apply. With at most 20 trees per owner (ADR 0011), one account can send at most 400 emails a day, which keeps a misused account from harming the site's sending reputation.
- **The email** has a plain text part and a simple HTML part. It names the tree, the site and the role, links to the site's sign-in and to the getting-started help page at `/help` (#126), and says how to sign in: with a code sent to that address, or with Google if it's a Google address. It names no one: not the person who sent it, nor anyone in the tree. The tree's name is the only text an owner chooses, and it's escaped in the HTML part.

### Deleting your own account

- **`GET /api/me/deletion`** says what deleting would do, as tree IDs: `treesToLeave`, `treesToDelete` (they're the only member) and `lastOwnerOf` (they're the only owner among other members). The account page needs only this request. Both routes act on the caller's own memberships, found from their user ID, so neither takes a tree ID or a tree role.
- **`POST /api/me/deletion`** with `{ "trees": [{ "treeId", "name" }] }` deletes the caller's memberships and their Cognito user, answering 204. Names given for trees that aren't deleted are ignored.
- Both routes answer 409 `admin_account` for someone in the admins group (#143), whatever their sign-in token says; they stop being an admin with `pnpm admin --remove` first, and the account page says so.
- It's refused with 409 `last_owner` while they're the last owner of a tree with other members; the response lists those trees' IDs so the page can name them. They make someone else an owner first.
- **Trees where they're the only member are deleted with the account.** The request must include each such tree's exact name, as typed by the member (400 `confirmation_mismatch` otherwise). Each starts a tree deletion as in ADR 0011, which keeps the owner's membership until it finishes; ADR 0011's rule that someone's only tree can't be deleted doesn't apply here, as they're leaving altogether.
- A tree that can't start its deletion because an import or clear is running answers 409 `import_in_progress` or `clear_in_progress` with its ID, and the account stays. Deletions already started carry on.
- Then the other memberships go, and finally the Cognito user. Each step can be repeated, so after a failure part way the member tries again; a tree whose deletion is still running then answers `clear_in_progress` until it finishes. An access token already issued stays valid until it expires, but with no memberships and no trees it can do nothing: every tree route needs a membership, and creating a tree needs one owned already (ADR 0011).

### The system admin

- **The role is a Cognito group, `admins`**, which Terraform adds to each user pool. Cognito puts the caller's groups in each access token as `cognito:groups`, so the API needs no lookup. API Gateway's JWT authorizer passes a list claim as a string such as `[admins]`, so the middleware reads both forms.
- **Only the `pnpm admin` script grants or removes it**, run from the owner's workstation and asking for "prod" to be typed in prod. The API function's role is never given `AdminAddUserToGroup` or `AdminRemoveUserFromGroup`, so nothing in the app can make an admin.
- **The admin never counts as a member of a tree.** Routes under `/api/trees/:treeId` check membership exactly as before and ignore the group. The admin's own routes live under `/api/admin`, behind a separate middleware check, and none of them returns people, families, sources, notes, imports or exports.
- **What the admin sees:** every account (email, status and when it was created), every invitation and membership, and every tree's name, owners, member count and creation date. To look inside a tree, the admin adds themselves as a member, which the tree's owners see in their list of members.
- **What the admin can do**, under the same rules as owners and members:

  | Route                                                     | What                                                                        |
  | --------------------------------------------------------- | --------------------------------------------------------------------------- |
  | `GET /api/admin/users`, `GET /api/admin/users/:userId`    | Accounts, with status and memberships                                       |
  | `GET /api/admin/trees`, `GET /api/admin/trees/:treeId`    | Trees, with owners and members                                              |
  | `POST /api/admin/trees`                                   | `{ name, ownerEmail }`: a tree with a new or existing owner, who is invited |
  | `/api/admin/trees/:treeId/invitations` and `/members/...` | The owner routes above, for any tree                                        |
  | `PUT /api/admin/users/:userId/sign-in`                    | `{ enabled }`: turn sign-in off or on                                       |
  | `GET`, `POST /api/admin/users/:userId/deletion`           | As "Delete my account": the plan, then deleting with typed tree names       |
  | `POST /api/admin/trees/:treeId/deletions`                 | A tree deletion (ADR 0011), confirmed with its name                         |

  The member routes are repeated under `/api/admin` and share their handlers, rather than letting the admin through the tree routes, so "tree routes need a membership" stays true without exceptions. The rules still hold for the admin: a tree keeps an owner, the limits apply, and an owner still owns at most 20 trees.

- **How it's built (#122):**
  - The shared middleware reads the groups claim once per request and marks the caller as admin. One check on `/api/admin/*` stops everyone else before any admin route runs, so a route added there can't miss it. Tree routes never look at the flag.
  - `GET /api/me` adds `admin: true` for the admin, and the web app's header then shows an Admin menu with links to the admin pages (#125, #172, ADR 0010).
  - Every tree route's access tests include the admin, who is in no tree, among the callers they refuse.
  - The local server's test sign-in takes the groups from an `x-test-groups` header, beside `x-test-user`. Its site admin is `local-admin`, in no tree.
  - `pnpm admin --env <env> --email <address> [--remove]` changes the group and prints user IDs only. Removing someone takes full effect when their access token expires, within an hour, as the API trusts the token's groups until then.
- **How the accounts, trees and members routes are built (#123):**
  - Lists come a page at a time, 50 accounts or trees, with a `nextCursor` for the next page. The accounts cursor is Cognito's own page token; the trees cursor is DynamoDB's position in the trees index, encoded, and the API refuses one whose keys aren't a tree's META item. A cursor the API didn't give is 400.
  - An account's status follows the rule below, from Cognito's enabled flag and whether any membership has `joinedAt`. Each tree shows its owners' emails and its member count from the tree's member items, so neither list reads family data.
  - `POST /api/admin/trees` creates the tree with the owner invited (`invitedAt`, `invitedBy` the admin), finding or creating their account, and sends the #118 email, which counts against the new tree's emails for the day. An existing account that already owns 20 trees is refused with 409 `tree_limit`. A failed email answers 502 `email_failed` with the member and the tree, which stays.
  - The member routes are registered twice from the same code, under `/trees/:treeId` behind an owner's role and under `/admin/trees/:treeId` behind a check that the tree exists. The repository is told the admin is asking, which leaves out its check that the asker is still an owner of the tree; the rules about owners and limits apply as for anyone.
  - Reads are logged too (`users_listed`, `user_viewed`, `trees_listed`, `tree_viewed`), since they show people's emails.
- **How turning sign-in off and deleting are built (#124):**
  - `PUT /api/admin/users/:userId/sign-in` turning sign-in off writes the API's mark first, so the API refuses the person at once even if Cognito then fails, then disables the Cognito user and signs them out everywhere. Turning it on enables the user, then removes the mark. Either can be repeated to finish what a failure left undone. It answers with the account as the admin's list shows it.
  - Deleting a user shares its code with deleting your own account (#121): the same plan from `GET`, the same `last_owner` refusal, and the exact name typed for each tree that goes with the account. The admin page asks whether they're sure; the API asks no more than #121 does. Memberships left by an account already gone from Cognito are still removed; a user with neither is 404. Deleting also removes the sign-in mark.
  - Deleting a tree is #109's deletion, confirmed with the exact name, without the rule that an owner keeps one tree: the admin can delete an owner's only tree, and the owner keeps their account. The admin follows it with the existing `GET /api/trees/:treeId/deletions/:deletionId`, which lets in whoever started it. Trees deleted along with a user's account record the admin as who started them.
  - Before turning sign-in off or deleting, the API refuses its caller's own account and asks Cognito for the target's groups, refusing an admin's with 409 `admin_account`.
  - The mark is left behind when an owner's removal deletes an account whose sign-in was off. It does no harm: Cognito never gives a new account the same user ID.
  - Logged as `sign_in_turned_off`, `sign_in_turned_on`, `user_deleted` and `tree_deletion_started`, with IDs only.
- **No one can turn off or delete an admin account through the API**, the admin included, their own account included; that goes through the script, so the site can't be left without anyone to look after it by one mistaken click. The admin's own routes refuse it with 409 `admin_account`; removing an admin from their last tree, by anyone, keeps their account; and "Delete my account" refuses an admin (#143).
- **Every admin action is logged** with the admin's user ID, the action, and the tree and user IDs it touched: never emails or names. CloudWatch keeps these logs as it keeps the others.
- **Account status for the admin's list:** _sign-in off_ when Cognito has the user disabled, otherwise _joined_ when any of their memberships has `joinedAt`, otherwise _invited_.

### Listing accounts and trees

- **Accounts** come from Cognito's `ListUsers`, a page of up to 60 at a time, with each account's memberships from the existing `GSI1` (`USER#<userId>`). At the site's size, tens to hundreds of accounts, that's a handful of calls a page.
- **Trees** are listed from `GSI1` too: each tree's `META` item gains `GSI1PK = TREES` and `GSI1SK = TREE#<treeId>`. Deleting a tree deletes `META`, which removes it from the list. A scan was ruled out: it would read every person and family in every tree to find the trees, which is slower as trees grow and means the admin's code reading family data it then throws away.
- **A one-off script, `pnpm backfill-accounts --env <env>`, fills both in** for data that predates this: each member item's email, looked up in Cognito by user ID, and each tree's `GSI1` keys. It never overwrites an email, so running it again changes nothing, and it prints counts only. It came with the members API (#117) and has been run in dev; the owner runs it in prod after that change is deployed.

### Turning sign-in off

- Turning sign-in off **disables the Cognito user and signs them out everywhere**, which revokes their refresh tokens. Cognito doesn't revoke access tokens already issued, and API Gateway's JWT authorizer only checks a token's signature and expiry, so on its own that would leave up to 60 minutes of access.
- **The API also refuses them at once.** Turning sign-in off sets `signInOff: true` on the account's own item, `USER#<userId>` / `ACCOUNT`; turning it on removes it, and the item with it unless it holds a display name (see Display names). The middleware reads that item on every request, alongside the membership it already reads, and answers 403 `sign_in_off` when it's set.
- The check costs one small DynamoDB read per request, a fraction of a cent a month at this site's traffic, and a few milliseconds.
- **Not chosen:** a 5-minute access token, Cognito's shortest, which would still leave minutes of access and make every open page refresh its tokens twelve times an hour; and a pre-token-generation trigger, which only affects tokens issued after the change.

### Display names

- **Each person can set the name the site shows for them** (#171), on Your account, so the header can show their initials (#172). The members of their trees see it in each tree's history (#195, ADR 0014). `PUT /api/me/name` takes `{ "name": "…" }` for the signed-in person only; the domain's schema trims it, allows up to 80 characters and no control characters, and treats an empty name as clearing it. `GET /api/me` includes `name` when one is set. Like everything else, the route refuses someone whose sign-in is off.
- **It's stored in DynamoDB**, as `displayName` on the account's own item, `USER#<userId>` / `ACCOUNT`, which also holds the sign-in mark. Each changes only its own attributes, and the item is deleted once it holds neither, under a condition that keeps whatever was written in the meantime. `GET /api/me` reads it strongly consistently, one more small read.
- **Not Cognito's `name` attribute.** Google sign-in maps Google's `name` onto it, and Cognito applies that mapping at every Google sign-in, so a name set on the site would quietly turn back into the Google one. It would also have meant a Cognito call on every page load and a new `AdminUpdateUserAttributes` permission, and the local server and end-to-end tests have no Cognito.
- **Deleting the account deletes the name**, however it happens: the person themselves, the admin, an owner removing them from their last tree, or leaving their last tree. The app wraps the account directory so that deleting an account removes the name first, then the Cognito user; if that second step fails, the name has still gone.
- **It's never logged**, not even its length: setting and clearing it log only the user ID. The privacy page says it's kept.

### Permissions

- The API function's role gains, on its own user pool only: `AdminCreateUser`, `AdminGetUser`, `AdminDeleteUser`, `AdminDisableUser`, `AdminEnableUser`, `AdminUserGlobalSignOut`, `AdminListGroupsForUser` and `ListUsers`, each with the issue that first needs it. Members (#117) need `ListUsers`, to find an account by user ID, since a pool that signs in by email gives each user a username of its own, and `AdminDeleteUser`. Invitations (#118) need `AdminGetUser` and `AdminCreateUser`. Turning sign-in off and on (#124) needs `AdminDisableUser`, `AdminEnableUser` and `AdminUserGlobalSignOut`, and refusing to do that or delete an admin's account needs `AdminListGroupsForUser`, which only reads. It gains `ses:SendEmail` from the environment's SES identity and its `noreply@` address only.
- The API function's environment gains `SITE_NAME`, `SITE_URL` and `EMAIL_FROM` for the email.
- These sit within the permissions boundary (`infra/bootstrap`), which already allows Cognito admin actions on the account's user pools and sending email.
- The `pnpm admin` script uses the owner's own AWS credentials, like `pnpm invite`, for `AdminAddUserToGroup`, `AdminRemoveUserFromGroup` and `AdminListGroupsForUser`.

## Consequences

- Owners invite and manage relatives in the app; `pnpm invite` stays for an environment's first owner and for scripted setups, and stores emails like the API.
- **Owners see their members' email addresses**, and the admin sees everyone's. The privacy page says so, and who the admin is.
- Leaving and account deletion close the privacy page's promise without email to the site. Leaving arrived with the Members page (#119): any member chooses Leave this tree from the tree's menu, and the privacy page says so. Account deletion arrived with #121: an account page, Your account in the menu, deletes it, and the privacy page says so.
- **The web app (#119):** owners manage members on a Members page linked from the tree's menu. A role saves as soon as it's chosen; removing someone and leaving a tree each ask first in a native dialog that says what happens to the account. An owner's Leave dialog checks the member list first, so the last owner is told to make another owner, or the only member to delete the tree, before the API would refuse. Someone leaving their only tree is signed out, since their account has gone, to a public goodbye page (#121).
- **Deleting your own account in the web app (#121):** the account page at `/account` loads the plan. The last owner of a tree with other members is shown a link to each such tree's Members page instead of a Delete button. Otherwise a dialog lists the trees they'll leave and asks for the exact name of each tree deleted with the account, as deleting a tree does. If the trees changed since the page loaded (409 `last_owner` or 400 `confirmation_mismatch`), the page says so and loads the plan again. Once the account has gone they're signed out of Cognito to `/goodbye`, which is listed among the app client's sign-out addresses.
- **The admin pages in the web app (#125)** do everything above from `/admin`: users and trees, searchable, an account's sign-in and deletion, a tree's members and deletion, and creating a tree for someone. ADR 0010 says how they're built.
- Every API request gains one DynamoDB read for the sign-in check.
- An account can exist with no trees for a moment after a removal, or for longer if the Cognito call fails; it can see nothing, and the admin's list shows it.
- Inviting needs the site's SES identity to keep its production access: bounces and complaints count against it. Error alarms are left out of this milestone; AWS emails the account about SES reputation problems, and the security review (#128) checks what's watched.
- ADR 0011's note that new trees need the invite script for members no longer applies.
