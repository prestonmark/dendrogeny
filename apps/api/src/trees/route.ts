import { randomUUID } from 'node:crypto'
import {
  createTreeRequestSchema,
  deleteTreeRequestSchema,
  recordIdSchema,
  renameTreeRequestSchema,
  type RenamedTree,
  type TreeSummary,
} from '@dendrogeny/domain'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { z } from 'zod'
import type { AuthEnv, createAuth } from '../auth/middleware.ts'
import type { ClearRepository } from '../clear/repository.ts'
import type { ClearStarter } from '../clear/starter.ts'
import { clearJobAsSeen } from '../clear/state.ts'
import type { AccountDirectory } from '../accounts/directory.ts'
import type { MembershipRepository } from '../members/repository.ts'
import { busyError } from '../running-job.ts'
import { startTreeDeletion } from './deletion.ts'
import { newOwner, newTreeRefusal } from './new-owner.ts'
import type { TreeRepository } from './repository.ts'

/** Requests are only `{ name }` or `{ confirm }`. */
const MAX_BODY_BYTES = 4_000

export interface TreeRouteOptions {
  trees: TreeRepository
  memberships: MembershipRepository
  /** For the new owner's email, which the access token doesn't carry (ADR 0003). */
  accounts: AccountDirectory
  clears: ClearRepository
  starter: ClearStarter
  /** The current time; tests may fix it. */
  now?: () => Date
}

function log(event: string, fields: Record<string, unknown>) {
  console.info(JSON.stringify({ level: 'info', event, ...fields }))
}

/** For a request that is only a name, or a confirmation. */
export const nameBodyLimit = bodyLimit({
  maxSize: MAX_BODY_BYTES,
  onError: (c) => c.json({ error: 'request_too_large' }, 413),
})

/** The body checked against the schema, or the 400 response to send. */
export async function readBody<T>(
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
 * Creating and deleting trees (#109, ADR 0011).
 *
 * - `POST /trees` creates a tree owned by the caller, who must own a tree already, up to
 *   MAX_OWNED_TREES.
 * - `POST /trees/:treeId/deletions` starts a deletion, for the owner, who confirms with the
 *   tree's exact name: a clear job that then removes the tree's members and the tree. The only
 *   tree someone owns can't be deleted, so they can always create another.
 * - `GET /trees/:treeId/deletions/:deletionId` follows it: for the owner while the tree
 *   exists, and afterwards for the person who deleted it.
 * - `PUT /trees/:treeId/name` renames the tree, for an owner (ADR 0012, #120).
 */
export function treeRoutes(
  { trees, memberships, accounts, clears, starter, now = () => new Date() }: TreeRouteOptions,
  auth: ReturnType<typeof createAuth>,
) {
  const routes = new Hono<AuthEnv>()

  routes.post('/trees', nameBodyLimit, async (c) => {
    const body = await readBody(c, createTreeRequestSchema)
    if ('response' in body) return body.response

    const userId = c.var.userId
    const refused = await newTreeRefusal(memberships, userId)
    if (refused) return c.json({ error: refused }, refused === 'forbidden' ? 403 : 409)

    const tree = { treeId: randomUUID(), name: body.data.name }
    await trees.createTreeWithOwner(tree, await newOwner(accounts, tree.treeId, userId))
    log('tree_created', { treeId: tree.treeId })
    const summary: TreeSummary = { ...tree, role: 'owner' }
    return c.json(summary, 201)
  })

  routes.put('/trees/:treeId/name', auth.requireRole('owner'), nameBodyLimit, async (c) => {
    const treeId = c.req.param('treeId')
    const body = await readBody(c, renameTreeRequestSchema)
    if ('response' in body) return body.response

    const outcome = await trees.renameTree(treeId, body.data.name, { userId: c.var.userId })
    if (outcome === 'no_tree') return c.json({ error: 'not_found' }, 404)
    if (outcome !== 'renamed') return c.json({ error: busyError(outcome) }, 409)

    // The ID only: a tree's name is the family's own text (CLAUDE.md).
    log('tree_renamed', { treeId, by: c.var.userId })
    const renamed: RenamedTree = { treeId, name: body.data.name }
    return c.json(renamed)
  })

  routes.post('/trees/:treeId/deletions', auth.requireRole('owner'), nameBodyLimit, async (c) => {
    const treeId = c.req.param('treeId')
    const body = await readBody(c, deleteTreeRequestSchema)
    if ('response' in body) return body.response

    const tree = await trees.getTree(treeId)
    if (!tree) return c.json({ error: 'not_found' }, 404)
    // Exactly the name: no trimming or folding of case, so it can't be typed by accident.
    if (body.data.confirm !== tree.name) return c.json({ error: 'confirmation_mismatch' }, 400)

    const owned = (await memberships.listTreesForUser(c.var.userId)).filter(
      (each) => each.role === 'owner',
    )
    if (owned.length <= 1) return c.json({ error: 'last_owned_tree' }, 409)

    const started = await startTreeDeletion({ clears, starter, now }, treeId, c.var.userId)
    if ('refused' in started) {
      return c.json({ error: started.refused }, started.refused === 'not_found' ? 404 : 409)
    }
    const { deletionId } = started

    const job = await clears.get(treeId, deletionId)
    if (!job) throw new Error('A deletion just started has gone')
    return c.json(clearJobAsSeen(job, now()), 202)
  })

  routes.get('/trees/:treeId/deletions/:deletionId', async (c) => {
    const treeId = c.req.param('treeId')
    const deletionId = c.req.param('deletionId')
    const userId = c.var.userId
    const [membership, found] = await Promise.all([
      memberships.getMembership(treeId, userId),
      recordIdSchema.safeParse(deletionId).success
        ? clears.get(treeId, deletionId)
        : Promise.resolve(undefined),
    ])
    const job = found?.deletesTree ? found : undefined
    // Once the tree has gone, so has the membership; the person who deleted it may still look.
    const allowed = membership?.role === 'owner' || job?.createdBy === userId
    if (!allowed) return c.json({ error: 'forbidden' }, 403)
    if (!recordIdSchema.safeParse(deletionId).success) {
      return c.json(
        { error: 'invalid_request', issues: [{ path: ['deletionId'], code: 'invalid_format' }] },
        400,
      )
    }
    return job ? c.json(clearJobAsSeen(job, now())) : c.json({ error: 'not_found' }, 404)
  })

  return routes
}
