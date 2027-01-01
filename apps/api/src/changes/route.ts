import {
  MAX_HISTORY_MEDIA,
  parseChangesRequest,
  type Change,
  type ChangeAbout,
  type Family,
  type Media,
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
  type Conflict,
  type RecordRepository,
  type TypedRecord,
} from '../records/repository.ts'
import {
  planChanges,
  recordsToRead,
  storedRecordsNeeded,
  unlinkedMedia,
  type StoredRecords,
} from './plan.ts'

/** The largest JSON request body (ADR 0009). */
const MAX_BODY_BYTES = 1_000_000
/** Tries at a plan that needs the tree unchanged, made again each time another edit changed it. */
const MAX_PLAN_ATTEMPTS = 3

export interface ChangeRouteDependencies {
  records: RecordRepository
  /** Read only to check what an undo or restore names. */
  history: Pick<HistoryRepository, 'get'>
}

/** The stored families a merged person is in that the merge says nothing of. */
function missedFamilies(
  changes: readonly Change[],
  merged: string,
  families: readonly Family[],
): Family[] {
  const named = new Set(
    changes.map((change) => (change.action === 'delete' ? change.id : change.record.id)),
  )
  return families.filter(
    ({ id, partners, children }) =>
      !named.has(id) &&
      (partners.includes(merged) || children.some(({ personId }) => personId === merged)),
  )
}

/** `POST /trees/:treeId/changes`: every edit, applied atomically, for editors and owners. */
export function changeRoutes(
  { records, history }: ChangeRouteDependencies,
  auth: ReturnType<typeof createAuth>,
) {
  const routes = new Hono<AuthEnv>()

  /**
   * What's wrong with the label, if anything. An undo or restore must name an edit in this
   * tree's own history: other entries can't be undone (#198). Entries stay for the life of the
   * tree, so this needn't be part of the write. A merge must be one: its changes update the
   * person kept and delete the other, as links to the other then move (#201).
   */
  async function aboutIssue(
    treeId: string,
    about: ChangeAbout,
    changes: readonly Change[],
  ): Promise<ValidationIssue | undefined> {
    if (about.kind === 'merge') {
      const updated = changes.some(
        (change) =>
          change.action === 'update' && change.type === 'person' && change.record.id === about.kept,
      )
      if (!updated) return { path: ['about', 'kept'], code: 'unknown_record' }
      const deleted = changes.some(
        (change) =>
          change.action === 'delete' && change.type === 'person' && change.id === about.merged,
      )
      return deleted ? undefined : { path: ['about', 'merged'], code: 'unknown_record' }
    }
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

  /** The media the changes take off records, as the history names them by file (#243). */
  async function readUnlinked(
    treeId: string,
    changes: readonly Change[],
    current: readonly TypedRecord[],
  ): Promise<Media[]> {
    const ids = unlinkedMedia(changes, current).slice(0, MAX_HISTORY_MEDIA)
    const found = await Promise.all(ids.map((id) => records.get(treeId, 'media', id)))
    return found.filter((record) => record !== undefined)
  }

  /** One stored record with its type, or undefined when the tree has none with that ID. */
  async function readTyped(
    treeId: string,
    type: RecordType,
    id: string,
  ): Promise<TypedRecord | undefined> {
    const record = await records.get(treeId, type, id)
    return record && ({ type, record } as TypedRecord)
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
      const issue = about && (await aboutIssue(treeId, about, changes))
      if (issue) return c.json({ error: 'invalid_request', issues: [issue] }, 400)
      const toRead = recordsToRead(changes)
      const keyText = (type: RecordType, id: string) => `${type}#${id}`

      for (let attempt = 1; ; attempt += 1) {
        const current = (
          await Promise.all(toRead.map(({ type, id }) => readTyped(treeId, type, id)))
        ).filter((record) => record !== undefined)
        // Cascades and new links to media are worked out from stored records read at a tree
        // version, and the write is pinned to it, so a link added or media deleted meanwhile
        // can't be missed (ADR 0009, ADR 0015).
        const needed = storedRecordsNeeded(changes, current)
        let treeVersion: number | undefined
        if (Object.values(needed).some(Boolean)) {
          treeVersion = await records.getTreeVersion(treeId)
          if (treeVersion === undefined) return c.json({ error: 'not_found' }, 404)
        }
        const [people, families, sources, media] = await Promise.all([
          needed.people ? records.list(treeId, 'person') : [],
          needed.families ? records.list(treeId, 'family') : [],
          needed.sources ? records.list(treeId, 'source') : [],
          needed.media ? records.list(treeId, 'media') : readUnlinked(treeId, changes, current),
        ])
        const stored: StoredRecords = { people, families, sources, media, current }

        // Deleting the merged person would take them out of a family they joined since the
        // merge was worked out, and lose the link rather than move it.
        const missed =
          about?.kind === 'merge' ? missedFamilies(changes, about.merged, stored.families) : []
        if (missed.length > 0) {
          const conflicts = missed.map(({ id, version }): Conflict => ({
            type: 'family',
            id,
            reason: 'changed',
            currentVersion: version,
          }))
          return c.json({ error: 'conflict', conflicts }, 409)
        }

        const plan = planChanges(changes, stored)
        if (!plan.ok) {
          return plan.issues
            ? c.json({ error: 'invalid_reference', issues: plan.issues }, 400)
            : c.json({ error: 'conflict', conflicts: plan.conflicts }, 409)
        }

        try {
          // Recorded in the tree's history as the caller's, in the same transaction (ADR 0014).
          const result = await records.write(treeId, plan.writes, {
            requireExisting: plan.requireExisting,
            ...(plan.files.length > 0 && { files: plan.files }),
            ...(plan.media.length > 0 && { media: plan.media }),
            ...(plan.pinned && { treeVersion }),
            by: c.get('userId'),
            ...(about && { about }),
          })
          return c.json(result)
        } catch (error) {
          if (error instanceof ConflictError) {
            // Conflicts on what the request names or links to are the editor's to resolve.
            // Conflicts only on cascaded records mean the plan needs making again.
            const named = new Set([
              ...changes.map((change) =>
                keyText(change.type, change.action === 'delete' ? change.id : change.record.id),
              ),
              ...plan.requireExisting.map((key) => keyText(key.type, key.id)),
            ])
            const conflicts = error.conflicts.filter((conflict) =>
              named.has(keyText(conflict.type, conflict.id)),
            )
            if (conflicts.length > 0 || !plan.pinned || attempt >= MAX_PLAN_ATTEMPTS) {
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
