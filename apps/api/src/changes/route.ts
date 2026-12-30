import {
  parseChangesRequest,
  type ChangeAbout,
  type RecordType,
  type ValidationIssue,
} from '@dendrogeny/domain'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { AuthEnv, createAuth } from '../auth/middleware.ts'
import type { HistoryRepository } from '../history/repository.ts'
import {
  ChangeTooLargeError,
  ConflictError,
  RecordTooLargeError,
  TreeBusyError,
  TreeNotFoundError,
  type RecordRepository,
} from '../records/repository.ts'
import { planChanges, storedRecordsNeeded, type StoredRecords } from './plan.ts'

/** The largest JSON request body (ADR 0009). */
const MAX_BODY_BYTES = 1_000_000
/** Tries at a cascade, worked out again each time another edit changed the tree meanwhile. */
const MAX_CASCADE_ATTEMPTS = 3

export interface ChangeRouteDependencies {
  records: RecordRepository
  /** Read only to check what an undo or restore names. */
  history: Pick<HistoryRepository, 'get'>
}

/** `POST /trees/:treeId/changes`: every edit, applied atomically, for editors and owners. */
export function changeRoutes(
  { records, history }: ChangeRouteDependencies,
  auth: ReturnType<typeof createAuth>,
) {
  const routes = new Hono<AuthEnv>()

  /**
   * What's wrong with an undo or restore label, if anything (#198). It must name an edit in
   * this tree's own history: other entries can't be undone. Entries stay for the life of the
   * tree, so this needn't be part of the write.
   */
  async function aboutIssue(
    treeId: string,
    about: ChangeAbout,
  ): Promise<ValidationIssue | undefined> {
    const entry = await history.get(treeId, about.entryId)
    if (entry?.kind !== 'edit') return { path: ['about', 'entryId'], code: 'unknown_entry' }
    if (
      about.kind === 'restore' &&
      !entry.records.some(({ type, id }) => type === about.type && id === about.id)
    ) {
      return { path: ['about', 'id'], code: 'unknown_record' }
    }
    return undefined
  }

  routes.post(
    '/trees/:treeId/changes',
    auth.requireRole('editor'),
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => c.json({ error: 'request_too_large' }, 413),
    }),
    async (c) => {
      const treeId = c.req.param('treeId')
      let body: unknown
      try {
        body = await c.req.json()
      } catch {
        return c.json(
          { error: 'invalid_request', issues: [{ path: [], code: 'invalid_json' }] },
          400,
        )
      }
      const parsed = parseChangesRequest(body)
      if (!parsed.success) return c.json({ error: 'invalid_request', issues: parsed.issues }, 400)

      const { changes, about } = parsed.data
      const issue = about && (await aboutIssue(treeId, about))
      if (issue) return c.json({ error: 'invalid_request', issues: [issue] }, 400)
      const needed = storedRecordsNeeded(changes)
      const keyText = (type: RecordType, id: string) => `${type}#${id}`

      for (let attempt = 1; ; attempt += 1) {
        // Cascades are worked out from stored records read at a tree version, and the write
        // is pinned to it, so a link added meanwhile can't be missed (ADR 0009).
        let treeVersion: number | undefined
        const stored: StoredRecords = { people: [], families: [] }
        if (needed.people || needed.families) {
          treeVersion = await records.getTreeVersion(treeId)
          if (treeVersion === undefined) return c.json({ error: 'not_found' }, 404)
          const [people, families] = await Promise.all([
            needed.people ? records.list(treeId, 'person') : [],
            needed.families ? records.list(treeId, 'family') : [],
          ])
          stored.people = people
          stored.families = families
        }

        const plan = planChanges(changes, stored)
        if (!plan.ok) return c.json({ error: 'invalid_reference', issues: plan.issues }, 400)

        try {
          // Recorded in the tree's history as the caller's, in the same transaction (ADR 0014).
          const result = await records.write(treeId, plan.writes, {
            requireExisting: plan.requireExisting,
            ...(plan.cascades && { treeVersion }),
            by: c.get('userId'),
            ...(about && { about }),
          })
          return c.json(result)
        } catch (error) {
          if (error instanceof ConflictError) {
            // Conflicts on what the request names or links to are the editor's to resolve.
            // Conflicts only on cascaded records mean the cascade needs working out again.
            const named = new Set([
              ...changes.map((change) =>
                keyText(change.type, change.action === 'delete' ? change.id : change.record.id),
              ),
              ...plan.requireExisting.map((key) => keyText(key.type, key.id)),
            ])
            const conflicts = error.conflicts.filter((conflict) =>
              named.has(keyText(conflict.type, conflict.id)),
            )
            if (conflicts.length > 0 || !plan.cascades || attempt >= MAX_CASCADE_ATTEMPTS) {
              return c.json({ error: 'conflict', conflicts }, 409)
            }
            continue
          }
          if (error instanceof RecordTooLargeError) {
            return c.json({ error: 'record_too_large', record: error.key }, 413)
          }
          if (error instanceof ChangeTooLargeError) {
            return c.json({ error: 'change_too_large' }, 413)
          }
          if (error instanceof TreeNotFoundError) return c.json({ error: 'not_found' }, 404)
          if (error instanceof TreeBusyError) {
            return c.json({ error: `${error.job}_in_progress` }, 409)
          }
          throw error
        }
      }
    },
  )

  return routes
}
