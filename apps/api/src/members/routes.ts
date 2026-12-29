import { roleChangeRequestSchema, type MemberList } from '@dendrogeny/domain'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { AccountDirectory } from '../accounts/directory.ts'
import { logAdminAction } from '../admin/log.ts'
import type { AuthEnv, createAuth } from '../auth/middleware.ts'
import { pathParam, type MemberAccess } from './access.ts'
import { LastOwnerError, NoLongerOwnerError, type MembershipRepository } from './repository.ts'

/** The body is `{ "role": "<role>" }`. */
const MAX_BODY_BYTES = 1_000

export interface MemberRouteOptions {
  memberships: MembershipRepository
  accounts: AccountDirectory
}

/** IDs, counts and outcomes only: never emails (CLAUDE.md). */
function log(event: string, fields: Record<string, unknown>) {
  console.info(JSON.stringify({ level: 'info', event, ...fields }))
}

/**
 * A tree's members (ADR 0012, #117):
 *
 * - `GET /trees/:treeId/members` (owner) lists them, with emails, roles and statuses.
 * - `PUT /trees/:treeId/members/:userId/role` (owner) gives someone another role.
 * - `DELETE /trees/:treeId/members/:userId` (owner) removes someone.
 * - `DELETE /trees/:treeId/membership` (any member) leaves the tree.
 *
 * A tree always keeps an owner (409 `last_owner`). Someone left in no tree has their account
 * deleted, and the answer is the same either way, so an owner doesn't learn whether the
 * person belongs to other trees.
 */
export function memberRoutes(options: MemberRouteOptions, auth: ReturnType<typeof createAuth>) {
  const routes = new Hono<AuthEnv>()
  const { memberships } = options
  const changes = createMemberChanges(options)

  routes.get('/trees/:treeId/members', auth.requireRole('owner'), async (c) => {
    const list: MemberList = { members: await memberships.listMembers(pathParam(c, 'treeId')) }
    return c.json(list)
  })

  routes.delete('/trees/:treeId/membership', auth.requireRole('viewer'), (c) =>
    changes.remove(c, pathParam(c, 'treeId'), c.var.userId, false),
  )

  routes.route(
    '/',
    memberChangeRoutes(options, { prefix: '/trees/:treeId', guard: auth.requireRole('owner') }),
  )
  return routes
}

/**
 * Changing a role and removing someone, for a tree's owners or for the admin (ADR 0012, #123),
 * under `<prefix>/members/:userId`, with the same rules either way.
 */
export function memberChangeRoutes(options: MemberRouteOptions, access: MemberAccess) {
  const routes = new Hono<AuthEnv>()
  const changes = createMemberChanges(options)
  const limit = bodyLimit({
    maxSize: MAX_BODY_BYTES,
    onError: (c) => c.json({ error: 'request_too_large' }, 413),
  })
  const admin = access.admin === true

  routes.put(`${access.prefix}/members/:userId/role`, access.guard, limit, async (c) => {
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: 'invalid_request', issues: [{ path: [], code: 'invalid_json' }] }, 400)
    }
    const parsed = roleChangeRequestSchema.safeParse(body)
    if (!parsed.success) {
      const issues = parsed.error.issues.map((issue) => ({
        path: issue.path.filter((part) => typeof part !== 'symbol'),
        code: issue.code,
      }))
      return c.json({ error: 'invalid_request', issues }, 400)
    }

    const treeId = pathParam(c, 'treeId')
    const userId = pathParam(c, 'userId')
    try {
      const member = await options.memberships.changeRole(
        treeId,
        userId,
        parsed.data.role,
        c.var.userId,
        { byAdmin: admin },
      )
      if (!member) return c.json({ error: 'not_found' }, 404)
      log('member_role_changed', { treeId, userId, role: member.role, by: c.var.userId })
      if (admin) logAdminAction(c.var.userId, 'member_role_changed', { treeId, userId })
      return c.json(member)
    } catch (error) {
      return changes.refusal(c, error)
    }
  })

  routes.delete(`${access.prefix}/members/:userId`, access.guard, (c) =>
    changes.remove(c, pathParam(c, 'treeId'), pathParam(c, 'userId'), admin),
  )

  return routes
}

/** Removing a member, shared by every route that does it. */
function createMemberChanges({ memberships, accounts }: MemberRouteOptions) {
  /** Answers for the errors a change can end in, or rethrows anything else. */
  function refusal(c: Context<AuthEnv>, error: unknown): Response {
    if (error instanceof LastOwnerError) return c.json({ error: 'last_owner' }, 409)
    if (error instanceof NoLongerOwnerError) return c.json({ error: 'forbidden' }, 403)
    throw error
  }

  /** Removes a membership, then the account of someone left in no tree. */
  async function remove(c: Context<AuthEnv>, treeId: string, userId: string, admin: boolean) {
    const by = c.var.userId
    let removed: boolean
    try {
      removed = await memberships.removeMembership(treeId, userId, by, { byAdmin: admin })
    } catch (error) {
      return refusal(c, error)
    }
    if (!removed) return c.json({ error: 'not_found' }, 404)
    log(by === userId ? 'member_left' : 'member_removed', { treeId, userId, by })
    if (admin) logAdminAction(by, 'member_removed', { treeId, userId })

    // The index is read eventually consistently, so the tree just left may still show.
    const remaining = (await memberships.listTreesForUser(userId)).filter(
      (tree) => tree.treeId !== treeId,
    )
    if (remaining.length === 0) {
      try {
        // The admin is in no tree by design: their account stays (ADR 0012, #143). The answer
        // is the same either way, so it doesn't say who the admin is.
        if (await accounts.isAdmin(userId)) {
          log('admin_account_kept', { userId })
        } else {
          await accounts.deleteAccount(userId)
          log('account_deleted', { userId })
        }
      } catch (error) {
        // An account with no trees can sign in but sees nothing, and the admin can delete it.
        // When it can't tell whether the account is an admin's, it keeps it.
        console.error(
          JSON.stringify({
            level: 'error',
            event: 'account_not_deleted',
            userId,
            errorType: error instanceof Error ? error.name : 'unknown',
          }),
        )
      }
    }
    return c.body(null, 204)
  }

  return { refusal, remove }
}
