import { randomUUID } from 'node:crypto'
import {
  accountDeletionRequestSchema,
  planAccountDeletion,
  type AccountDeletionPlan,
} from '@dendrogeny/domain'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { AuthEnv } from '../auth/middleware.ts'
import type { ClearRepository } from '../clear/repository.ts'
import type { ClearStarter } from '../clear/starter.ts'
import type { MembershipRepository } from '../members/repository.ts'
import type { TreeRepository } from '../trees/repository.ts'
import type { AccountDirectory } from './directory.ts'

/** At most MAX_OWNED_TREES trees, each an ID and a name. */
const MAX_BODY_BYTES = 8_000

export interface AccountRouteOptions {
  memberships: MembershipRepository
  trees: TreeRepository
  accounts: AccountDirectory
  clears: ClearRepository
  starter: ClearStarter
  /** The current time; tests may fix it. */
  now?: () => Date
}

/** IDs and counts only: never emails or tree names (CLAUDE.md). */
function log(event: string, fields: Record<string, unknown>) {
  console.info(JSON.stringify({ level: 'info', event, ...fields }))
}

/**
 * Deleting your own account (ADR 0012, #121). Both routes act only on the caller's own
 * memberships, found from their user ID, so they need no tree role.
 *
 * - `GET /me/deletion` says what deleting would do: the trees left, the trees deleted with the
 *   account because the caller is their only member, and the trees that stop it because the
 *   caller is their only owner among other members.
 * - `POST /me/deletion` does it: 409 `last_owner` while any tree would be left without an
 *   owner; 400 `confirmation_mismatch` unless each tree to delete comes with its exact name.
 *   Then it starts each tree's deletion (#109), leaves the other trees and deletes the
 *   account. Each step can be repeated, so a failure part way can be followed by trying again.
 */
export function accountRoutes({
  memberships,
  trees,
  accounts,
  clears,
  starter,
  now = () => new Date(),
}: AccountRouteOptions) {
  const routes = new Hono<AuthEnv>()
  const limit = bodyLimit({
    maxSize: MAX_BODY_BYTES,
    onError: (c) => c.json({ error: 'request_too_large' }, 413),
  })

  async function planFor(userId: string): Promise<AccountDeletionPlan> {
    const summaries = await memberships.listTreesForUser(userId)
    const withMembers = await Promise.all(
      summaries.map(async ({ treeId }) => ({
        treeId,
        members: await memberships.listMembers(treeId),
      })),
    )
    // The index is read eventually consistently: a tree just left may still be listed.
    return planAccountDeletion(
      userId,
      withMembers.filter(({ members }) => members.some((member) => member.userId === userId)),
    )
  }

  /** Starts a tree's deletion; the error code when it can't start. */
  async function startDeletion(treeId: string, userId: string): Promise<string | undefined> {
    const deletionId = randomUUID()
    const outcome = await clears.start({
      treeId,
      id: deletionId,
      createdBy: userId,
      startedAt: now(),
      deletesTree: true,
    })
    // Gone already, perhaps by an earlier try.
    if (outcome === 'no_tree') return undefined
    if (outcome === 'import_running') return 'import_in_progress'
    if (outcome === 'clear_running') return 'clear_in_progress'
    log('tree_deletion_started', { treeId, clearId: deletionId, by: userId })
    try {
      await starter.start({ treeId, clearId: deletionId })
    } catch (error) {
      // Nothing will run the job: fail it, so the tree isn't held for five minutes.
      await clears.fail(treeId, deletionId, 'internal_error', now())
      throw error
    }
    return undefined
  }

  routes.get('/me/deletion', async (c) => c.json(await planFor(c.var.userId)))

  routes.post('/me/deletion', limit, async (c: Context<AuthEnv>) => {
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: 'invalid_request', issues: [{ path: [], code: 'invalid_json' }] }, 400)
    }
    const parsed = accountDeletionRequestSchema.safeParse(body)
    if (!parsed.success) {
      const issues = parsed.error.issues.map((issue) => ({
        path: issue.path.filter((part) => typeof part !== 'symbol'),
        code: issue.code,
      }))
      return c.json({ error: 'invalid_request', issues }, 400)
    }

    const userId = c.var.userId
    const plan = await planFor(userId)
    if (plan.lastOwnerOf.length > 0) {
      return c.json({ error: 'last_owner', trees: plan.lastOwnerOf }, 409)
    }

    // Exactly the name, as for deleting a tree: no trimming or folding of case.
    const typed = new Map(parsed.data.trees.map((tree) => [tree.treeId, tree.name]))
    const names = await Promise.all(
      plan.treesToDelete.map(async (treeId) => ({ treeId, tree: await trees.getTree(treeId) })),
    )
    const unconfirmed = names
      .filter(({ treeId, tree }) => tree !== undefined && typed.get(treeId) !== tree.name)
      .map(({ treeId }) => treeId)
    if (unconfirmed.length > 0) {
      return c.json({ error: 'confirmation_mismatch', trees: unconfirmed }, 400)
    }

    for (const treeId of plan.treesToDelete) {
      const refused = await startDeletion(treeId, userId)
      if (refused !== undefined) return c.json({ error: refused, trees: [treeId] }, 409)
    }
    for (const treeId of plan.treesToLeave) {
      // false when they had left already; the plan has checked no tree loses its last owner.
      await memberships.removeMembership(treeId, userId, userId)
    }
    await accounts.deleteAccount(userId)
    log('account_deleted', {
      userId,
      treesLeft: plan.treesToLeave.length,
      treesDeleted: plan.treesToDelete.length,
      byThemselves: true,
    })
    return c.body(null, 204)
  })

  return routes
}
