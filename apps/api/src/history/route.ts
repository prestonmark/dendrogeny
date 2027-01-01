import {
  HISTORY_PAGE_SIZE,
  RECORD_HISTORY_PAGE_SIZE,
  recordIdSchema,
  type HistoryActor,
  type HistoryCopy,
  type HistoryEditEntry,
  type HistoryImportEntry,
  type HistoryEntry,
  type HistoryEntryDetail,
  type HistoryMember,
  type HistoryPage,
  type RecordChange,
  type RecordHistoryPage,
  type RecordType,
} from '@dendrogeny/domain'
import { Hono, type Context } from 'hono'
import { z } from 'zod'
import type { AuthEnv, createAuth } from '../auth/middleware.ts'
import type { FileRepository } from '../media/repository.ts'
import type { MembershipRepository } from '../members/repository.ts'
import type { NameRepository } from '../names/repository.ts'
import { InvalidCursorError } from '../paging.ts'
import type { RecordRepository } from '../records/repository.ts'
import { busyError } from '../running-job.ts'
import { filesInHistory } from './files.ts'
import type { HistoryRepository, StoredHistoryEntry } from './repository.ts'

/**
 * The most bytes of records' data one answer carries, so it stays well inside Lambda's 6 MB
 * response limit however large the records (ADR 0014).
 */
export const HISTORY_RESPONSE_BYTES = 3_000_000

/** How many records' copies an entry reads at once. */
const COPY_READS = 10

/** The path segment for each type of record (ADR 0009). */
const COLLECTIONS: Record<RecordType, string> = {
  person: 'people',
  family: 'families',
  source: 'sources',
  media: 'media',
}

export interface HistoryRouteDependencies {
  /** Read only to tell whether a record is this tree's. */
  records: Pick<RecordRepository, 'get'>
  history: HistoryRepository
  /** Only to delete the files of photos whose history is removed (#243). */
  files: Pick<FileRepository, 'deleteUnused'>
  memberships: MembershipRepository
  names: NameRepository
}

/**
 * A tree's history, for any member (ADR 0014): who changed which records, and when, and the
 * tree's other changes (#209). Names are
 * put to user IDs as it's read, so a member's name now shows on all their entries, and anyone
 * no longer a member shows as a former member.
 */
export function historyRoutes(
  { records, history, files, memberships, names }: HistoryRouteDependencies,
  auth: ReturnType<typeof createAuth>,
) {
  const routes = new Hono<AuthEnv>()

  /** Each entry with who made it, and any member it names, as the caller may see them. */
  async function shown(
    c: Context<AuthEnv>,
    entries: StoredHistoryEntry[],
  ): Promise<HistoryEntry[]> {
    const treeId = c.req.param('treeId') ?? ''
    const caller = c.var.userId
    const isOwner = c.var.membership.role === 'owner'
    const members = new Map((await memberships.listMembers(treeId)).map((m) => [m.userId, m]))
    const mentioned = entries.flatMap((entry) => [
      ...(entry.admin ? [] : [entry.userId]),
      ...(hasMember(entry) ? [entry.memberId] : []),
    ])
    const named = new Map(
      await Promise.all(
        [...new Set(mentioned)]
          .filter((userId) => members.has(userId))
          .map(async (userId) => [userId, await names.getName(userId)] as const),
      ),
    )

    const memberOf = (userId: string): HistoryMember => {
      const member = members.get(userId)
      if (!member) return { kind: 'former' }
      const name = named.get(userId)
      return {
        kind: 'member',
        ...(name !== undefined && { name }),
        ...(isOwner && member.email !== undefined && { email: member.email }),
        ...(userId === caller && { you: true as const }),
      }
    }
    return entries.map((stored): HistoryEntry => {
      const by: HistoryActor = stored.admin ? { kind: 'admin' } : memberOf(stored.userId)
      // Never a user ID, nor whether it was the admin but as `by`.
      const entry: Record<string, unknown> = { ...stored }
      delete entry.userId
      delete entry.admin
      delete entry.memberId
      return {
        ...entry,
        by,
        ...(hasMember(stored) && { member: memberOf(stored.memberId) }),
      } as HistoryEntry
    })
  }

  /** The entries that change records, as the caller may see them, for a record's own history. */
  async function shownChanges(c: Context<AuthEnv>, entries: StoredHistoryEntry[]) {
    return (await shown(c, entries)).filter(
      (entry): entry is HistoryEditEntry | HistoryImportEntry =>
        entry.kind === 'edit' || entry.kind === 'import',
    )
  }

  routes.get('/trees/:treeId/history', auth.requireRole('viewer'), async (c) => {
    const cursor = c.req.query('cursor')
    let page: Awaited<ReturnType<HistoryRepository['list']>>
    try {
      page = await history.list(c.req.param('treeId'), {
        ...(cursor !== undefined && { cursor }),
        limit: HISTORY_PAGE_SIZE,
      })
    } catch (error) {
      if (error instanceof InvalidCursorError) return badCursor(c)
      throw error
    }
    const body: HistoryPage = {
      entries: await shown(c, page.entries),
      ...(page.nextCursor !== undefined && { nextCursor: page.nextCursor }),
    }
    return c.json(body)
  })

  routes.get('/trees/:treeId/history/:entryId', auth.requireRole('viewer'), async (c) => {
    const entryId = c.req.param('entryId')
    if (!z.uuid().safeParse(entryId).success) {
      // Names the field, never echoing the value (ADR 0009).
      return c.json(
        { error: 'invalid_request', issues: [{ path: ['entryId'], code: 'invalid_format' }] },
        400,
      )
    }
    // Another tree's entry isn't under this tree's key, so it is simply not found.
    const entry = await history.get(c.req.param('treeId'), entryId)
    if (!entry) return c.json({ error: 'not_found' }, 404)
    const [shownEntry] = await shown(c, [entry])
    if (!shownEntry) return c.json({ error: 'not_found' }, 404)
    // Only edits list the records they change. A merged import can change thousands, whose copies
    // are in each record's own history (#202).
    if (entry.kind !== 'edit') {
      const detail: HistoryEntryDetail = { ...shownEntry, copies: [] }
      return c.json(detail)
    }

    // Each record's copies in the entry's order, read a few at a time, until they'd make the
    // answer too large; those past it are left for the record's own history.
    const treeId = c.req.param('treeId')
    const copies: HistoryCopy[] = []
    let bytes = 0
    let full = false
    for (let start = 0; start < entry.records.length; start += COPY_READS) {
      const batch = entry.records.slice(start, start + COPY_READS)
      const read = full
        ? []
        : await Promise.all(
            batch.map(({ type, id }) => history.getCopy(treeId, entryId, { type, id })),
          )
      for (const [index, { type, id }] of batch.entries()) {
        const copy = read[index]
        if (!full && copy && bytes + copy.bytes > HISTORY_RESPONSE_BYTES) full = true
        if (full) {
          copies.push({ type, id, unavailable: 'too_large' })
        } else if (!copy) {
          copies.push({ type, id, unavailable: 'not_kept' })
        } else if (copy.removed) {
          copies.push({ type, id, unavailable: 'removed' })
        } else {
          bytes += copy.bytes
          copies.push({
            type,
            id,
            ...(copy.before && { before: copy.before }),
            ...(copy.after && { after: copy.after }),
          } as HistoryCopy)
        }
      }
    }
    const detail: HistoryEntryDetail = { ...shownEntry, copies }
    return c.json(detail)
  })

  for (const [type, collection] of Object.entries(COLLECTIONS) as [RecordType, string][]) {
    routes.get(
      `/trees/:treeId/${collection}/:id/history`,
      auth.requireRole('viewer'),
      async (c) => {
        const id = c.req.param('id')
        if (!recordIdSchema.safeParse(id).success) {
          return c.json(
            { error: 'invalid_request', issues: [{ path: ['id'], code: 'invalid_format' }] },
            400,
          )
        }
        const treeId = c.req.param('treeId')
        const cursor = c.req.query('cursor')
        let page: Awaited<ReturnType<HistoryRepository['listCopies']>>
        try {
          // Another tree's record has no copies under this tree's history, so it has none here.
          page = await history.listCopies(
            treeId,
            { type, id },
            {
              ...(cursor !== undefined && { cursor }),
              limit: RECORD_HISTORY_PAGE_SIZE,
              maxBytes: HISTORY_RESPONSE_BYTES,
            },
          )
        } catch (error) {
          if (error instanceof InvalidCursorError) return badCursor(c)
          throw error
        }
        const entries = await history.getMany(
          treeId,
          page.copies.map((copy) => copy.entryId),
        )
        const byId = new Map(
          (await shownChanges(c, entries)).map((entry) => [entry.entryId, entry]),
        )
        const changes = page.copies.flatMap(({ entryId, copy }): RecordChange[] => {
          const entry = byId.get(entryId)
          if (!entry) return []
          if (copy.removed) return [{ entry, removed: true }]
          return [
            {
              entry,
              ...(copy.before && { before: copy.before }),
              ...(copy.after && { after: copy.after }),
            } as RecordChange,
          ]
        })
        const body: RecordHistoryPage = {
          changes,
          ...(page.nextCursor !== undefined && { nextCursor: page.nextCursor }),
        }
        return c.json(body)
      },
    )

    // Removes what the history kept of one record, for a request to remove someone's details
    // (#211). The record itself, if it's still in the tree, doesn't change.
    routes.delete(
      `/trees/:treeId/${collection}/:id/history`,
      auth.requireRole('owner'),
      async (c) => {
        const id = c.req.param('id')
        if (!recordIdSchema.safeParse(id).success) {
          return c.json(
            { error: 'invalid_request', issues: [{ path: ['id'], code: 'invalid_format' }] },
            400,
          )
        }
        const treeId = c.req.param('treeId')
        const key = { type, id }
        // Before the copies that name them go.
        const fileIds = await filesInHistory(history, treeId, key)
        // In the tree now, or in its history: another tree's record is neither.
        const known =
          fileIds.length > 0 ||
          (await records.get(treeId, type, id)) !== undefined ||
          (await history.listCopies(treeId, key, { limit: 1, maxBytes: 0 })).copies.length > 0
        if (!known) return c.json({ error: 'not_found' }, 404)

        const outcome = await history.removeCopies(treeId, key, { userId: c.var.userId })
        if (outcome === 'no_tree') return c.json({ error: 'not_found' }, 404)
        if (outcome !== 'removed') return c.json({ error: busyError(outcome) }, 409)
        // A deleted photo's file is only kept to put it back, which can't be done now.
        await files.deleteUnused(treeId, fileIds)
        return c.body(null, 204)
      },
    )
  }

  return routes
}

/** The summary entries that name a member besides whoever made them. */
type MemberEntry = Extract<StoredHistoryEntry, { memberId: string }>

function hasMember(entry: StoredHistoryEntry): entry is MemberEntry {
  return 'memberId' in entry
}

function badCursor(c: Context) {
  return c.json(
    { error: 'invalid_request', issues: [{ path: ['cursor'], code: 'invalid_cursor' }] },
    400,
  )
}
