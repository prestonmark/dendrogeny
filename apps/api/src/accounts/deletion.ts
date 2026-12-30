import {
  accountDeletionRequestSchema,
  planAccountDeletion,
  type AccountDeletionPlan,
  type AccountDeletionRequest,
} from '@dendrogeny/domain'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { AuthEnv } from '../auth/middleware.ts'
import type { ClearRepository } from '../clear/repository.ts'
import type { ClearStarter } from '../clear/starter.ts'
import type { MembershipRepository } from '../members/repository.ts'
import { startTreeDeletion } from '../trees/deletion.ts'
import type { TreeRepository } from '../trees/repository.ts'
import type { AccountDirectory } from './directory.ts'

/** At most MAX_OWNED_TREES trees, each an ID and a name. */
export const ACCOUNT_DELETION_BODY_BYTES = 8_000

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

/** Why an account couldn't be deleted, as the API's error code, with the trees that stopped it. */
export interface AccountDeletionRefusal {
  refused:
    | 'admin_account'
    | 'last_owner'
    | 'confirmation_mismatch'
    | 'import_in_progress'
    | 'clear_in_progress'
  trees: string[]
}

/** The HTTP status for each refusal. */
export const refusalStatus = (refusal: AccountDeletionRefusal) =>
  refusal.refused === 'confirmation_mismatch' ? 400 : 409

/**
 * Deleting an account (ADR 0012), by the person themselves (#121) or by the admin (#124), who
 * follow the same rules: what deleting would do, and doing it.
 */
export function createAccountDeletion({
  memberships,
  trees,
  accounts,
  clears,
  starter,
  now = () => new Date(),
}: AccountRouteOptions) {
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

  /**
   * Refuses an admin's account (#143), and refuses while any tree would be left without an
   * owner, or unless each tree to delete
   * comes with its exact name. Then starts each tree's deletion (#109), leaves the other
   * trees and deletes the account. Each step can be repeated, so a failure part way can be
   * followed by trying again. `by` is who asked, who can follow the trees' deletions.
   */
  async function deleteAccount(
    userId: string,
    request: AccountDeletionRequest,
    by: string,
  ): Promise<{ deleted: AccountDeletionPlan } | AccountDeletionRefusal> {
    // An admin's account can't be deleted through the API, their own included (#143).
    if (await accounts.isAdmin(userId)) return { refused: 'admin_account', trees: [] }
    const plan = await planFor(userId)
    if (plan.lastOwnerOf.length > 0) return { refused: 'last_owner', trees: plan.lastOwnerOf }

    // Exactly the name, as for deleting a tree: no trimming or folding of case.
    const typed = new Map(request.trees.map((tree) => [tree.treeId, tree.name]))
    const names = await Promise.all(
      plan.treesToDelete.map(async (treeId) => ({ treeId, tree: await trees.getTree(treeId) })),
    )
    const unconfirmed = names
      .filter(({ treeId, tree }) => tree !== undefined && typed.get(treeId) !== tree.name)
      .map(({ treeId }) => treeId)
    if (unconfirmed.length > 0) return { refused: 'confirmation_mismatch', trees: unconfirmed }

    for (const treeId of plan.treesToDelete) {
      const started = await startTreeDeletion({ clears, starter, now }, treeId, by)
      // A tree gone already, perhaps by an earlier try, needs nothing more.
      if ('refused' in started && started.refused !== 'not_found') {
        return { refused: started.refused, trees: [treeId] }
      }
    }
    for (const treeId of plan.treesToLeave) {
      // false when they had left already; the plan has checked no tree loses its last owner.
      // The history shows them leaving, or the admin removing them (#209).
      await memberships.removeMembership(treeId, userId, by, { byAdmin: by !== userId })
    }
    await accounts.deleteAccount(userId)
    log('account_deleted', {
      userId,
      treesLeft: plan.treesToLeave.length,
      treesDeleted: plan.treesToDelete.length,
      byThemselves: by === userId,
    })
    return { deleted: plan }
  }

  return { planFor, deleteAccount }
}

/**
 * Deleting your own account (ADR 0012, #121). Both routes act only on the caller's own
 * memberships, found from their user ID, so they need no tree role.
 *
 * - `GET /me/deletion` says what deleting would do: the trees left, the trees deleted with the
 *   account because the caller is their only member, and the trees that stop it because the
 *   caller is their only owner among other members.
 * - Both answer 409 `admin_account` for an admin (#143): they stop being one first.
 * - `POST /me/deletion` does it: 409 `last_owner` while any tree would be left without an
 *   owner; 400 `confirmation_mismatch` unless each tree to delete comes with its exact name.
 */
export function accountRoutes(options: AccountRouteOptions) {
  const routes = new Hono<AuthEnv>()
  const deletion = createAccountDeletion(options)
  const limit = bodyLimit({
    maxSize: ACCOUNT_DELETION_BODY_BYTES,
    onError: (c) => c.json({ error: 'request_too_large' }, 413),
  })

  routes.get('/me/deletion', async (c) => {
    const userId = c.var.userId
    // By the admins group, not the token, which says admin until it expires.
    if (await options.accounts.isAdmin(userId)) return c.json({ error: 'admin_account' }, 409)
    return c.json(await deletion.planFor(userId))
  })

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
    const outcome = await deletion.deleteAccount(userId, parsed.data, userId)
    if ('refused' in outcome) {
      return c.json({ error: outcome.refused, trees: outcome.trees }, refusalStatus(outcome))
    }
    return c.body(null, 204)
  })

  return routes
}
