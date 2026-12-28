import { randomUUID } from 'node:crypto'
import {
  ADMIN_PAGE_SIZE,
  MAX_OWNED_TREES,
  accountStatus,
  adminTreeRequestSchema,
  type AdminTree,
  type AdminTreeDetail,
  type AdminTreeList,
  type AdminUser,
  type AdminUserList,
  type Member,
} from '@dendrogeny/domain'
import { Hono, type Context, type MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { findOrCreateAccount, type Account, type AccountDirectory } from '../accounts/directory.ts'
import type { AuthEnv } from '../auth/middleware.ts'
import { invitationEmail, type Site } from '../email/invitation.ts'
import type { Mailer } from '../email/mailer.ts'
import { pathParam } from '../members/access.ts'
import { invitationRoutes } from '../members/invitations.ts'
import type { MembershipRepository } from '../members/repository.ts'
import { memberChangeRoutes } from '../members/routes.ts'
import { InvalidCursorError } from '../paging.ts'
import type { TreeInfo, TreeRepository } from '../trees/repository.ts'
import { logAdminAction } from './log.ts'

/** The body is `{ name, ownerEmail }`. */
const MAX_BODY_BYTES = 1_000

/** A list's cursor, as Cognito or the trees list gives it. Anything else is refused unread. */
const CURSOR = /^[A-Za-z0-9+/=_-]{1,4096}$/

export interface AdminRouteOptions {
  memberships: MembershipRepository
  accounts: AccountDirectory
  trees: TreeRepository
  mailer: Mailer
  site: Site
  /** How many accounts or trees one page holds. */
  pageSize?: number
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
 *
 * Every action is logged with the admin's user ID and the IDs it touched.
 */
export function adminRoutes({
  memberships,
  accounts,
  trees,
  mailer,
  site,
  pageSize = ADMIN_PAGE_SIZE,
}: AdminRouteOptions) {
  const routes = new Hono<AuthEnv>()
  const limit = bodyLimit({
    maxSize: MAX_BODY_BYTES,
    onError: (c) => c.json({ error: 'request_too_large' }, 413),
  })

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
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: 'invalid_request', issues: [{ path: [], code: 'invalid_json' }] }, 400)
    }
    const parsed = adminTreeRequestSchema.safeParse(body)
    if (!parsed.success) {
      const issues = parsed.error.issues.map((issue) => ({
        path: issue.path.filter((part) => typeof part !== 'symbol'),
        code: issue.code,
      }))
      return c.json({ error: 'invalid_request', issues }, 400)
    }
    const { name, ownerEmail } = parsed.data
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

  const access = { prefix: '/admin/trees/:treeId', guard: requireTree, admin: true }
  routes.route('/', memberChangeRoutes({ memberships, accounts }, access))
  routes.route('/', invitationRoutes({ memberships, accounts, trees, mailer, site }, access))

  return routes
}
