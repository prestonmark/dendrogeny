import { randomUUID } from 'node:crypto'
import {
  ADMIN_PAGE_SIZE,
  MAX_OWNED_TREES,
  accountDeletionRequestSchema,
  accountStatus,
  adminSignInRequestSchema,
  adminTreeRequestSchema,
  deleteTreeRequestSchema,
  type AdminTree,
  type AdminTreeDetail,
  type AdminTreeList,
  type AdminUser,
  type AdminUserList,
  type Member,
} from '@dendrogeny/domain'
import { Hono, type Context, type MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { z } from 'zod'
import {
  ACCOUNT_DELETION_BODY_BYTES,
  createAccountDeletion,
  refusalStatus,
} from '../accounts/deletion.ts'
import { findOrCreateAccount, type Account, type AccountDirectory } from '../accounts/directory.ts'
import type { AuthEnv } from '../auth/middleware.ts'
import type { ClearRepository } from '../clear/repository.ts'
import type { ClearStarter } from '../clear/starter.ts'
import { clearJobAsSeen } from '../clear/state.ts'
import { invitationEmail, type Site } from '../email/invitation.ts'
import type { Mailer } from '../email/mailer.ts'
import { pathParam } from '../members/access.ts'
import { invitationRoutes } from '../members/invitations.ts'
import type { MembershipRepository } from '../members/repository.ts'
import { memberChangeRoutes } from '../members/routes.ts'
import { InvalidCursorError } from '../paging.ts'
import type { SignInRepository } from '../sign-in/repository.ts'
import { startTreeDeletion } from '../trees/deletion.ts'
import type { TreeInfo, TreeRepository } from '../trees/repository.ts'
import { logAdminAction } from './log.ts'

/** The bodies are `{ name, ownerEmail }`, `{ enabled }` or `{ confirm }`. */
const MAX_BODY_BYTES = 1_000

/** A list's cursor, as Cognito or the trees list gives it. Anything else is refused unread. */
const CURSOR = /^[A-Za-z0-9+/=_-]{1,4096}$/

export interface AdminRouteOptions {
  memberships: MembershipRepository
  accounts: AccountDirectory
  trees: TreeRepository
  /** Accounts whose sign-in is off, which the API refuses (#124). */
  signIns: SignInRepository
  clears: ClearRepository
  starter: ClearStarter
  mailer: Mailer
  site: Site
  /** How many accounts or trees one page holds. */
  pageSize?: number
  /** The current time; tests may fix it. */
  now?: () => Date
}

const errorType = (error: unknown) => (error instanceof Error ? error.name : 'unknown')

/** IDs and outcomes only: never emails or tree names (CLAUDE.md). */
function log(level: 'info' | 'error', event: string, fields: Record<string, unknown>) {
  console[level](JSON.stringify({ level, event, ...fields }))
}

/**
 * The site admin's accounts and trees (ADR 0012, #123), all behind the admin check on
 * `/admin/*` in app.ts. Nothing here reads or returns family data.
 *
 * - `GET /admin/users?cursor=` and `GET /admin/users/:userId`: accounts, with status and
 *   memberships, from Cognito a page at a time.
 * - `GET /admin/trees?cursor=` and `GET /admin/trees/:treeId`: trees, with owners and member
 *   counts, from the trees index; one tree with its members.
 * - `POST /admin/trees` with `{ name, ownerEmail }`: a tree for an owner, new or not, who is
 *   invited to it.
 * - Under `/admin/trees/:treeId`: inviting, sending again, changing roles and removing, with
 *   the owners' handlers and rules.
 * - `PUT /admin/users/:userId/sign-in` with `{ enabled }` (#124): turns an account's sign-in
 *   off, disabling it in Cognito, signing it out everywhere and marking it for the API to
 *   refuse at once; or back on.
 * - `GET` and `POST /admin/users/:userId/deletion` (#124): deleting an account as the person
 *   could themselves (#121), with the same plan, refusals and typed tree names.
 * - `POST /admin/trees/:treeId/deletions` with `{ confirm }` (#124): deleting any tree, as its
 *   owner could (#109), but even an owner's only tree. The admin follows it with
 *   `GET /trees/:treeId/deletions/:deletionId`, which lets in whoever started it.
 *
 * No admin account can have its sign-in turned off or be deleted here, the admin's own
 * included: that goes through the `pnpm admin` script (ADR 0012).
 *
 * Every action is logged with the admin's user ID and the IDs it touched.
 */
export function adminRoutes({
  memberships,
  accounts,
  trees,
  signIns,
  clears,
  starter,
  mailer,
  site,
  pageSize = ADMIN_PAGE_SIZE,
  now = () => new Date(),
}: AdminRouteOptions) {
  const routes = new Hono<AuthEnv>()
  const tooLarge = (c: Context) => c.json({ error: 'request_too_large' }, 413)
  const limit = bodyLimit({ maxSize: MAX_BODY_BYTES, onError: tooLarge })
  const deletionLimit = bodyLimit({ maxSize: ACCOUNT_DELETION_BODY_BYTES, onError: tooLarge })
  const deletion = createAccountDeletion({ memberships, trees, accounts, clears, starter, now })

  /** The body checked against the schema, or the 400 response to send. */
  async function readBody<T>(
    c: Context<AuthEnv>,
    schema: z.ZodType<T>,
  ): Promise<{ data: T } | { response: Response }> {
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return {
        response: c.json(
          { error: 'invalid_request', issues: [{ path: [], code: 'invalid_json' }] },
          400,
        ),
      }
    }
    const parsed = schema.safeParse(body)
    if (!parsed.success) {
      const issues = parsed.error.issues.map((issue) => ({
        path: issue.path.filter((part) => typeof part !== 'symbol'),
        code: issue.code,
      }))
      return { response: c.json({ error: 'invalid_request', issues }, 400) }
    }
    return { data: parsed.data }
  }

  /**
   * The account in the path, unless it's an admin's, the caller's own included: then the 409
   * to answer. Undefined when there's no such account.
   */
  async function nonAdminAccount(
    c: Context<AuthEnv>,
    userId: string,
  ): Promise<{ account: Account | undefined } | { response: Response }> {
    const refuse = () => ({ response: c.json({ error: 'admin_account' }, 409) })
    if (userId === c.var.userId) return refuse()
    const account = await accounts.getAccount(userId)
    if (account && (await accounts.isAdmin(userId))) return refuse()
    return { account }
  }

  const isEmpty = (plan: {
    treesToLeave: string[]
    treesToDelete: string[]
    lastOwnerOf: string[]
  }) => plan.treesToLeave.length + plan.treesToDelete.length + plan.lastOwnerOf.length === 0

  /** The cursor asked for, or the 400 to answer when it can't be one. */
  function cursorOf(c: Context<AuthEnv>): { cursor?: string } | { response: Response } {
    const cursor = c.req.query('cursor')
    if (cursor === undefined) return {}
    if (!CURSOR.test(cursor)) return { response: badCursor(c) }
    return { cursor }
  }

  const badCursor = (c: Context<AuthEnv>) =>
    c.json(
      { error: 'invalid_request', issues: [{ path: ['cursor'], code: 'invalid_cursor' }] },
      400,
    )

  async function toAdminUser(account: Account): Promise<AdminUser> {
    const held = await memberships.listMembershipsForUser(account.userId)
    return {
      userId: account.userId,
      ...(account.email !== undefined && { email: account.email }),
      status: accountStatus({
        enabled: account.enabled,
        joinedAny: held.some((membership) => membership.joined),
      }),
      ...(account.createdAt !== undefined && { createdAt: account.createdAt }),
      memberships: held.map(({ treeId, treeName, role }) => ({ treeId, treeName, role })),
    }
  }

  function toAdminTree(tree: TreeInfo, members: Member[]): AdminTree {
    return {
      treeId: tree.treeId,
      name: tree.name,
      ...(tree.createdAt !== undefined && { createdAt: tree.createdAt }),
      memberCount: members.length,
      owners: members
        .filter((member) => member.role === 'owner')
        .map(({ userId, email }) => ({ userId, ...(email !== undefined && { email }) })),
    }
  }

  /** For the admin's member routes: the tree in the path must exist. */
  const requireTree: MiddlewareHandler<AuthEnv> = async (c, next) => {
    const tree = await trees.getTree(pathParam(c, 'treeId'))
    if (!tree) return c.json({ error: 'not_found' }, 404)
    await next()
  }

  routes.get('/admin/users', async (c) => {
    const asked = cursorOf(c)
    if ('response' in asked) return asked.response
    let page
    try {
      page = await accounts.listAccounts({ ...asked, limit: pageSize })
    } catch (error) {
      if (error instanceof InvalidCursorError) return badCursor(c)
      throw error
    }
    const list: AdminUserList = {
      users: await Promise.all(page.accounts.map(toAdminUser)),
      ...(page.nextCursor !== undefined && { nextCursor: page.nextCursor }),
    }
    logAdminAction(c.var.userId, 'users_listed', {})
    return c.json(list)
  })

  routes.get('/admin/users/:userId', async (c) => {
    const userId = c.req.param('userId')
    const account = await accounts.getAccount(userId)
    if (!account) return c.json({ error: 'not_found' }, 404)
    const user = await toAdminUser(account)
    logAdminAction(c.var.userId, 'user_viewed', { userId })
    return c.json(user)
  })

  routes.get('/admin/trees', async (c) => {
    const asked = cursorOf(c)
    if ('response' in asked) return asked.response
    let page
    try {
      page = await trees.listTrees({ ...asked, limit: pageSize })
    } catch (error) {
      if (error instanceof InvalidCursorError) return badCursor(c)
      throw error
    }
    const list: AdminTreeList = {
      trees: await Promise.all(
        page.trees.map(async (tree) =>
          toAdminTree(tree, await memberships.listMembers(tree.treeId)),
        ),
      ),
      ...(page.nextCursor !== undefined && { nextCursor: page.nextCursor }),
    }
    logAdminAction(c.var.userId, 'trees_listed', {})
    return c.json(list)
  })

  routes.get('/admin/trees/:treeId', async (c) => {
    const treeId = c.req.param('treeId')
    const tree = await trees.getTreeInfo(treeId)
    if (!tree) return c.json({ error: 'not_found' }, 404)
    const members = await memberships.listMembers(treeId)
    const detail: AdminTreeDetail = { ...toAdminTree(tree, members), members }
    logAdminAction(c.var.userId, 'tree_viewed', { treeId })
    return c.json(detail)
  })

  routes.post('/admin/trees', limit, async (c) => {
    const body = await readBody(c, adminTreeRequestSchema)
    if ('response' in body) return body.response
    const { name, ownerEmail } = body.data
    const adminId = c.var.userId

    // An owner still owns at most MAX_OWNED_TREES, checked before an account is made.
    const existing = await accounts.findByEmail(ownerEmail)
    if (existing !== undefined) {
      const owned = (await memberships.listTreesForUser(existing)).filter(
        (tree) => tree.role === 'owner',
      )
      if (owned.length >= MAX_OWNED_TREES) return c.json({ error: 'tree_limit' }, 409)
    }

    const { userId, created } = await findOrCreateAccount(accounts, ownerEmail)
    const treeId = randomUUID()
    try {
      await trees.createTreeWithOwner(
        { treeId, name },
        { treeId, userId, role: 'owner', email: ownerEmail, invitedBy: adminId },
      )
    } catch (error) {
      if (created) {
        await accounts.deleteAccount(userId).catch((undoError: unknown) => {
          log('error', 'account_not_deleted', { userId, errorType: errorType(undoError) })
        })
      }
      throw error
    }
    log('info', 'tree_created', { treeId })
    logAdminAction(adminId, 'tree_created', { treeId, userId })

    const [info, member] = await Promise.all([
      trees.getTreeInfo(treeId),
      memberships.getMember(treeId, userId),
    ])
    if (!info || !member) throw new Error('A tree just created has gone')
    // The tree's first invitation counts against its emails for the day, as any other.
    await memberships.countInvitation(treeId)
    const message = invitationEmail({ kind: 'invited', treeName: name, role: 'owner', site })
    try {
      await mailer.send({ to: ownerEmail, ...message })
    } catch (error) {
      log('error', 'invitation_not_sent', { treeId, userId, errorType: errorType(error) })
      return c.json({ error: 'email_failed', member, tree: { treeId, name } }, 502)
    }
    log('info', 'invitation_sent', { treeId, userId, kind: 'invited', by: adminId })
    return c.json(toAdminTree(info, [member]), 201)
  })

  routes.put('/admin/users/:userId/sign-in', limit, async (c) => {
    const body = await readBody(c, adminSignInRequestSchema)
    if ('response' in body) return body.response
    const userId = c.req.param('userId')
    const target = await nonAdminAccount(c, userId)
    if ('response' in target) return target.response
    if (!target.account) return c.json({ error: 'not_found' }, 404)

    const adminId = c.var.userId
    const { enabled } = body.data
    if (enabled) {
      // Cognito first: until the mark goes, the API refuses them, so neither half is left open.
      await accounts.setSignIn(userId, true)
      await signIns.turnOn(userId)
    } else {
      // The mark first, so the API refuses them at once even if Cognito then fails.
      await signIns.turnOff(userId, adminId, now())
      await accounts.setSignIn(userId, false)
    }
    logAdminAction(adminId, enabled ? 'sign_in_turned_on' : 'sign_in_turned_off', { userId })
    return c.json(await toAdminUser({ ...target.account, enabled }))
  })

  routes.get('/admin/users/:userId/deletion', async (c) => {
    const userId = c.req.param('userId')
    const [account, plan] = await Promise.all([
      accounts.getAccount(userId),
      deletion.planFor(userId),
    ])
    if (!account && isEmpty(plan)) return c.json({ error: 'not_found' }, 404)
    return c.json(plan)
  })

  routes.post('/admin/users/:userId/deletion', deletionLimit, async (c) => {
    const body = await readBody(c, accountDeletionRequestSchema)
    if ('response' in body) return body.response
    const userId = c.req.param('userId')
    const target = await nonAdminAccount(c, userId)
    if ('response' in target) return target.response
    // Memberships left by an account that has already gone are still removed.
    if (!target.account && isEmpty(await deletion.planFor(userId))) {
      return c.json({ error: 'not_found' }, 404)
    }

    const adminId = c.var.userId
    const outcome = await deletion.deleteAccount(userId, body.data, adminId)
    if ('refused' in outcome) {
      return c.json({ error: outcome.refused, trees: outcome.trees }, refusalStatus(outcome))
    }
    // The account has gone, so its sign-in mark has nothing left to guard.
    await signIns.turnOn(userId)
    logAdminAction(adminId, 'user_deleted', { userId })
    return c.body(null, 204)
  })

  routes.post('/admin/trees/:treeId/deletions', limit, async (c) => {
    const body = await readBody(c, deleteTreeRequestSchema)
    if ('response' in body) return body.response
    const treeId = c.req.param('treeId')
    const tree = await trees.getTree(treeId)
    if (!tree) return c.json({ error: 'not_found' }, 404)
    // Exactly the name: no trimming or folding of case, so it can't be typed by accident.
    if (body.data.confirm !== tree.name) return c.json({ error: 'confirmation_mismatch' }, 400)

    const adminId = c.var.userId
    const started = await startTreeDeletion({ clears, starter, now }, treeId, adminId)
    if ('refused' in started) {
      return c.json({ error: started.refused }, started.refused === 'not_found' ? 404 : 409)
    }
    logAdminAction(adminId, 'tree_deletion_started', { treeId })
    const job = await clears.get(treeId, started.deletionId)
    if (!job) throw new Error('A deletion just started has gone')
    return c.json(clearJobAsSeen(job, now()), 202)
  })

  const access = { prefix: '/admin/trees/:treeId', guard: requireTree, admin: true }
  routes.route('/', memberChangeRoutes({ memberships, accounts }, access))
  routes.route('/', invitationRoutes({ memberships, accounts, trees, mailer, site }, access))

  return routes
}
