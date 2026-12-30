import { z } from 'zod'
import { RECORD_TYPES, recordIdSchema } from './records.ts'

/**
 * A tree's history as its members read it (ADR 0014, #195): who changed which records, and
 * when. Entries never hold names or family data, only IDs and versions.
 */

/** How many entries one page of the history holds. */
export const HISTORY_PAGE_SIZE = 50

/** What one entry did to one record. */
export const HISTORY_ACTIONS = ['create', 'update', 'delete'] as const

export type HistoryAction = (typeof HISTORY_ACTIONS)[number]

/** One record an entry changed: a deletion names the version deleted, others the version written. */
export const historyRecordSchema = z.object({
  type: z.enum(RECORD_TYPES),
  id: recordIdSchema,
  action: z.enum(HISTORY_ACTIONS),
  version: z.number().int().min(1),
})

export type HistoryRecord = z.infer<typeof historyRecordSchema>

/**
 * Who made an entry, as the caller may see them. A current member shows by the display name
 * they chose, if any, and to owners by email address too, as on the Members page. Anyone no
 * longer a member is a former member, with nothing to identify them. Never a user ID.
 */
export const historyActorSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('member'),
    name: z.string().optional(),
    email: z.string().optional(),
    /** The caller made it. */
    you: z.literal(true).optional(),
  }),
  z.strictObject({ kind: z.literal('former') }),
])

export type HistoryActor = z.infer<typeof historyActorSchema>

/** One entry: an edit through the changes endpoint, with every record it wrote. */
export const historyEntrySchema = z.object({
  entryId: z.uuid(),
  at: z.iso.datetime(),
  kind: z.literal('edit'),
  by: historyActorSchema,
  /** The tree version the edit made. */
  treeVersion: z.number().int().min(0),
  records: z.array(historyRecordSchema),
})

export type HistoryEntry = z.infer<typeof historyEntrySchema>

/** Response of GET /api/trees/:treeId/history: newest first, with a cursor while there may be more. */
export const historyPageSchema = z.object({
  entries: z.array(historyEntrySchema),
  nextCursor: z.string().optional(),
})

export type HistoryPage = z.infer<typeof historyPageSchema>
