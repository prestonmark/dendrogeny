import { z } from 'zod'
import {
  RECORD_TYPES,
  familySchema,
  personSchema,
  recordIdSchema,
  sourceSchema,
} from './records.ts'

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

/** How many changes one page of a record's history holds (#196). */
export const RECORD_HISTORY_PAGE_SIZE = 20

/** Why an entry gives no copies of a record: none was saved, or they'd make the answer too large. */
export const COPY_UNAVAILABLE = ['not_kept', 'too_large'] as const

/** A record before and after one entry: none before a create, none after a delete. */
const copiesOf = <T extends z.ZodType>(type: (typeof RECORD_TYPES)[number], schema: T) =>
  z.object({
    type: z.literal(type),
    id: recordIdSchema,
    before: schema.optional(),
    after: schema.optional(),
  })

export const historyCopySchema = z.union([
  z.object({
    type: z.enum(RECORD_TYPES),
    id: recordIdSchema,
    unavailable: z.enum(COPY_UNAVAILABLE),
  }),
  copiesOf('person', personSchema),
  copiesOf('family', familySchema),
  copiesOf('source', sourceSchema),
])

export type HistoryCopy = z.infer<typeof historyCopySchema>

/** Response of GET /api/trees/:treeId/history/:entryId: the entry, with each record's copies in its order. */
export const historyEntryDetailSchema = historyEntrySchema.extend({
  copies: z.array(historyCopySchema),
})

export type HistoryEntryDetail = z.infer<typeof historyEntryDetailSchema>

const anyRecordSchema = z.union([personSchema, familySchema, sourceSchema])

/** One change to a record: the entry that made it, and the record before and after. */
export const recordChangeSchema = z.object({
  entry: historyEntrySchema,
  before: anyRecordSchema.optional(),
  after: anyRecordSchema.optional(),
})

export type RecordChange = z.infer<typeof recordChangeSchema>

/**
 * Response of GET /api/trees/:treeId/{people,families,sources}/:id/history: newest first, with a
 * cursor while there may be more.
 */
export const recordHistoryPageSchema = z.object({
  changes: z.array(recordChangeSchema),
  nextCursor: z.string().optional(),
})

export type RecordHistoryPage = z.infer<typeof recordHistoryPageSchema>
