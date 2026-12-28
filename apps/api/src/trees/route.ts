import { randomUUID } from 'node:crypto'
import {
  MAX_OWNED_TREES,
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

const limit = bodyLimit({
  maxSize: MAX_BODY_BYTES,
  onError: (c) => c.json({ error: 'request_too_large' }, 413),
})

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

  routes.post('/trees', limit, async (c) => {
    const body = await readBody(c, createTreeRequestSchema)
    if ('response' in body) return body.response

    const userId = c.var.userId
    const owned = (await memberships.listTreesForUser(userId)).filter(
      (tree) => tree.role === 'owner',
    )
    if (owned.length === 0) return c.json({ error: 'forbidden' }, 403)
    if (owned.length >= MAX_OWNED_TREES) return c.json({ error: 'tree_limit' }, 409)

    const tree = { treeId: randomUUID(), name: body.data.name }
    // The owner's email goes on their member item (ADR 0012); the tree is made without it if
    // the lookup fails, and the backfill can fill it in.
    const email = await accounts.emailOf(userId).catch((error: unknown) => {
      const errorType = error instanceof Error ? error.name : 'unknown'
      console.warn(JSON.stringify({ level: 'warn', event: 'owner_email_not_found', errorType }))
      return undefined
    })
    await trees.createTreeWithOwner(tree, {
      treeId: tree.treeId,
      userId,
      role: 'owner',
      ...(email !== undefined && { email }),
      // They're signed in as they create it.
      joined: true,
    })
    log('tree_created', { treeId: tree.treeId })
    const summary: TreeSummary = { ...tree, role: 'owner' }
    return c.json(summary, 201)
  })

  routes.put('/trees/:treeId/name', auth.requireRole('owner'), limit, async (c) => {
    const treeId = c.req.param('treeId')
    const body = await readBody(c, renameTreeRequestSchema)
    if ('response' in body) return body.response

    const outcome = await trees.renameTree(treeId, body.data.name)
    if (outcome === 'no_tree') return c.json({ error: 'not_found' }, 404)
    if (outcome === 'import_running') return c.json({ error: 'import_in_progress' }, 409)
    if (outcome === 'clear_running') return c.json({ error: 'clear_in_progress' }, 409)

    // The ID only: a tree's name is the family's own text (CLAUDE.md).
    log('tree_renamed', { treeId, by: c.var.userId })
    const renamed: RenamedTree = { treeId, name: body.data.name }
    return c.json(renamed)
  })

  routes.post('/trees/:treeId/deletions', auth.requireRole('owner'), limit, async (c) => {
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

    const deletionId = randomUUID()
    const outcome = await clears.start({
      treeId,
      id: deletionId,
      createdBy: c.var.userId,
      startedAt: now(),
      deletesTree: true,
    })
    if (outcome === 'no_tree') return c.json({ error: 'not_found' }, 404)
    if (outcome === 'import_running') return c.json({ error: 'import_in_progress' }, 409)
    if (outcome === 'clear_running') return c.json({ error: 'clear_in_progress' }, 409)

    log('tree_deletion_started', { treeId, clearId: deletionId })
    try {
      await starter.start({ treeId, clearId: deletionId })
    } catch (error) {
      // Nothing will run the job: fail it, so the tree isn't held for five minutes.
      await clears.fail(treeId, deletionId, 'internal_error', now())
      throw error
    }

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
