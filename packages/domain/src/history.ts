import { z } from 'zod'
import { changeAboutSchema } from './changes.ts'
import { CLEAR_FAILURES } from './clear.ts'
import { IMPORT_FAILURES } from './imports.ts'
import {
  MEDIA_FORMATS,
  RECORD_TYPES,
  familySchema,
  mediaSchema,
  personSchema,
  recordIdSchema,
  sourceSchema,
} from './records.ts'
import { roleSchema } from './roles.ts'

/**
 * A tree's history as its members read it (ADR 0014, #195): who changed which records, and
 * when, and a summary entry for each other change to the tree (#209). Entries never hold
 * names, emails or family data, only IDs, versions, roles and counts.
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

/** What an edit did to one photo or document (#243). */
export const HISTORY_MEDIA_CHANGES = ['added', 'edited', 'deleted', 'linked', 'unlinked'] as const

/** The most photos and documents an entry says something of. */
export const MAX_HISTORY_MEDIA = 100

/**
 * One photo or document an edit changed, or linked to or unlinked from a record, so that lists
 * of changes can say so and show it without reading copies. One both linked and unlinked is there
 * twice. Like the rest of an entry, it has no title or other details.
 */
export const historyMediaSchema = z.object({
  id: recordIdSchema,
  change: z.enum(HISTORY_MEDIA_CHANGES),
  fileId: recordIdSchema,
  format: z.enum(MEDIA_FORMATS),
})

export type HistoryMedia = z.infer<typeof historyMediaSchema>

/**
 * A member an entry names, as the caller may see them. A current member shows by the display
 * name they chose, if any, and to owners by email address too, as on the Members page. Anyone
 * no longer a member is a former member, with nothing to identify them. Never a user ID.
 */
export const historyMemberSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('member'),
    name: z.string().optional(),
    email: z.string().optional(),
    /** The caller. */
    you: z.literal(true).optional(),
  }),
  z.strictObject({ kind: z.literal('former') }),
])

export type HistoryMember = z.infer<typeof historyMemberSchema>

/**
 * Who made an entry: a member as historyMemberSchema shows them, or the site admin, who is in
 * no tree and shows with nothing to identify them (ADR 0012).
 */
export const historyActorSchema = z.discriminatedUnion('kind', [
  ...historyMemberSchema.options,
  z.strictObject({ kind: z.literal('admin') }),
])

export type HistoryActor = z.infer<typeof historyActorSchema>

/** What every entry has: its ID, when, and who made it. */
const entryBase = {
  entryId: z.uuid(),
  at: z.iso.datetime(),
  by: historyActorSchema,
}

/** How many people, families and sources an import added or a clear deleted. */
export const historyCountsSchema = z.object({
  people: z.number().int().min(0),
  families: z.number().int().min(0),
  sources: z.number().int().min(0),
})

export type HistoryCounts = z.infer<typeof historyCountsSchema>

/** How a background job that ran ended. */
export const HISTORY_OUTCOMES = ['done', 'failed'] as const

/** An import's outcome. A merged import's entry is there from its start (#202). */
export const IMPORT_OUTCOMES = ['started', ...HISTORY_OUTCOMES] as const

/** An edit through the changes endpoint, with every record it wrote. */
export const historyEditEntrySchema = z.object({
  ...entryBase,
  kind: z.literal('edit'),
  /** The tree version the edit made. */
  treeVersion: z.number().int().min(0),
  records: z.array(historyRecordSchema),
  /** Left out when there are none, and in entries made before #243. */
  media: z.array(historyMediaSchema).optional(),
  /** The entry it undid, or whose version of a record it restored (#198). */
  about: changeAboutSchema.optional(),
})

export type HistoryEditEntry = z.infer<typeof historyEditEntrySchema>

/**
 * An import that ran, by whoever started it. A merged import has `changed` once it's done, and
 * the copies of the records it changed name its entry (#202).
 */
export const historyImportEntrySchema = z.object({
  ...entryBase,
  kind: z.literal('import'),
  importId: recordIdSchema,
  outcome: z.enum(IMPORT_OUTCOMES),
  /** What it added. */
  counts: historyCountsSchema.optional(),
  /** What a merged import changed of the tree's own. */
  changed: historyCountsSchema.optional(),
  failure: z.enum(IMPORT_FAILURES).optional(),
})

export type HistoryImportEntry = z.infer<typeof historyImportEntrySchema>

const entryOptions = [
  historyEditEntrySchema,
  /** The home person set, or cleared when there is no personId. */
  z.object({ ...entryBase, kind: z.literal('home_person'), personId: recordIdSchema.optional() }),
  /** The tree renamed. The name isn't kept: the tree shows its current one. */
  z.object({ ...entryBase, kind: z.literal('rename') }),
  z.object({
    ...entryBase,
    kind: z.literal('member_invited'),
    member: historyMemberSchema,
    role: roleSchema,
  }),
  z.object({
    ...entryBase,
    kind: z.literal('member_role'),
    member: historyMemberSchema,
    role: roleSchema,
  }),
  z.object({ ...entryBase, kind: z.literal('member_removed'), member: historyMemberSchema }),
  /** The member who left is `by`. */
  z.object({ ...entryBase, kind: z.literal('member_left') }),
  historyImportEntrySchema,
  /** A clear that ran, or a deletion of the tree that failed, by whoever started it. */
  z.object({
    ...entryBase,
    kind: z.literal('clear'),
    clearId: recordIdSchema,
    outcome: z.enum(HISTORY_OUTCOMES),
    counts: historyCountsSchema.optional(),
    failure: z.enum(CLEAR_FAILURES).optional(),
    deletesTree: z.literal(true).optional(),
  }),
  /** A member downloaded the tree as a GEDCOM file. */
  z.object({ ...entryBase, kind: z.literal('download') }),
  /** A member cloned the tree (#199). */
  z.object({ ...entryBase, kind: z.literal('cloned') }),
  /** The tree began as a clone. Which tree it came from isn't kept here. */
  z.object({ ...entryBase, kind: z.literal('copied_from_tree') }),
  /** An owner removed every copy kept of one record until then (#211). */
  z.object({
    ...entryBase,
    kind: z.literal('history_removed'),
    record: z.object({ type: z.enum(RECORD_TYPES), id: recordIdSchema }),
  }),
] as const

/** One entry: an edit, or a summary of another change to the tree. */
export const historyEntrySchema = z.discriminatedUnion('kind', entryOptions)

export type HistoryEntry = z.infer<typeof historyEntrySchema>

/** What an entry can be. */
export type HistoryEntryKind = HistoryEntry['kind']

/** Response of GET /api/trees/:treeId/history: newest first, with a cursor while there may be more. */
export const historyPageSchema = z.object({
  entries: z.array(historyEntrySchema),
  nextCursor: z.string().optional(),
})

export type HistoryPage = z.infer<typeof historyPageSchema>

/** How many changes one page of a record's history holds (#196). */
export const RECORD_HISTORY_PAGE_SIZE = 20

/**
 * Why an entry gives no copies of a record: none was saved, they'd make the answer too large, or
 * an owner removed them (#211).
 */
export const COPY_UNAVAILABLE = ['not_kept', 'too_large', 'removed'] as const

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
  copiesOf('media', mediaSchema),
])

export type HistoryCopy = z.infer<typeof historyCopySchema>

/**
 * Response of GET /api/trees/:treeId/history/:entryId: the entry, with each record's copies in
 * its order. Summary entries change no records, so have none.
 */
export const historyEntryDetailSchema = z.intersection(
  historyEntrySchema,
  z.object({ copies: z.array(historyCopySchema) }),
)

export type HistoryEntryDetail = z.infer<typeof historyEntryDetailSchema>

// Media come before sources: one with a title has all a source needs, and would lose the rest.
const anyRecordSchema = z.union([personSchema, familySchema, mediaSchema, sourceSchema])

/**
 * One change to a record: the entry that made it, an edit or a merged import, and the record
 * before and after, unless an owner has removed them (#211).
 */
export const recordChangeSchema = z.object({
  entry: z.discriminatedUnion('kind', [historyEditEntrySchema, historyImportEntrySchema]),
  before: anyRecordSchema.optional(),
  after: anyRecordSchema.optional(),
  removed: z.literal(true).optional(),
})

export type RecordChange = z.infer<typeof recordChangeSchema>

/**
 * Response of GET /api/trees/:treeId/{people,families,sources,media}/:id/history: newest first, with a
 * cursor while there may be more.
 */
export const recordHistoryPageSchema = z.object({
  changes: z.array(recordChangeSchema),
  nextCursor: z.string().optional(),
})

export type RecordHistoryPage = z.infer<typeof recordHistoryPageSchema>
