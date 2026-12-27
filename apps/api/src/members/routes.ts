import { roleChangeRequestSchema, type MemberList } from '@dendrogeny/domain'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { AccountDirectory } from '../accounts/directory.ts'
import type { AuthEnv, createAuth } from '../auth/middleware.ts'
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
export function memberRoutes(
  { memberships, accounts }: MemberRouteOptions,
  auth: ReturnType<typeof createAuth>,
) {
  const routes = new Hono<AuthEnv>()
  const limit = bodyLimit({
    maxSize: MAX_BODY_BYTES,
    onError: (c) => c.json({ error: 'request_too_large' }, 413),
  })

  /** Answers for the errors a change can end in, or rethrows anything else. */
  function refusal(c: Context<AuthEnv>, error: unknown): Response {
    if (error instanceof LastOwnerError) return c.json({ error: 'last_owner' }, 409)
    if (error instanceof NoLongerOwnerError) return c.json({ error: 'forbidden' }, 403)
    throw error
  }

  /** Removes a membership, then the account of someone left in no tree. */
  async function remove(c: Context<AuthEnv>, treeId: string, userId: string, by: string) {
    let removed: boolean
    try {
      removed = await memberships.removeMembership(treeId, userId, by)
    } catch (error) {
      return refusal(c, error)
    }
    if (!removed) return c.json({ error: 'not_found' }, 404)
    log(by === userId ? 'member_left' : 'member_removed', { treeId, userId, by })

    // The index is read eventually consistently, so the tree just left may still show.
    const remaining = (await memberships.listTreesForUser(userId)).filter(
      (tree) => tree.treeId !== treeId,
    )
    if (remaining.length === 0) {
      try {
        await accounts.deleteAccount(userId)
        log('account_deleted', { userId })
      } catch (error) {
        // An account with no trees can sign in but sees nothing, and the admin can delete it.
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

  routes.get('/trees/:treeId/members', auth.requireRole('owner'), async (c) => {
    const list: MemberList = { members: await memberships.listMembers(c.req.param('treeId')) }
    return c.json(list)
  })

  routes.put('/trees/:treeId/members/:userId/role', auth.requireRole('owner'), limit, async (c) => {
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

    const treeId = c.req.param('treeId')
    const userId = c.req.param('userId')
    try {
      const member = await memberships.changeRole(treeId, userId, parsed.data.role, c.var.userId)
      if (!member) return c.json({ error: 'not_found' }, 404)
      log('member_role_changed', { treeId, userId, role: member.role, by: c.var.userId })
      return c.json(member)
    } catch (error) {
      return refusal(c, error)
    }
  })

  routes.delete('/trees/:treeId/members/:userId', auth.requireRole('owner'), (c) =>
    remove(c, c.req.param('treeId'), c.req.param('userId'), c.var.userId),
  )

  routes.delete('/trees/:treeId/membership', auth.requireRole('viewer'), (c) =>
    remove(c, c.req.param('treeId'), c.var.userId, c.var.userId),
  )

  return routes
}
