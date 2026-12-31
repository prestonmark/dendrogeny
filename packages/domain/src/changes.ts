import { z } from 'zod'
import type { ValidationIssue } from './api.ts'
import {
  RECORD_TYPES,
  familyContentSchema,
  mediaContentSchema,
  personContentSchema,
  recordIdSchema,
  sourceContentSchema,
} from './records.ts'

/**
 * `POST /api/trees/:treeId/changes`: creates, updates and deletes applied all together or not
 * at all (ADR 0009). Updates replace the whole record, and every update and delete names the
 * version the editor started from.
 */

/**
 * The most changes one request may hold, before the server adds any cascades. Undoing the
 * deletion of a photo linked to 50 records takes 51.
 */
export const MAX_CHANGES = 60

const versionSchema = z.number().int().min(1)

const contents = {
  person: personContentSchema,
  family: familyContentSchema,
  source: sourceContentSchema,
  media: mediaContentSchema,
}

const createBase = {
  action: z.literal('create'),
  /**
   * For a deleted record made again with its ID (#198): the version it was deleted at. The new
   * record gets the next, so a version number never means two states of one record.
   */
  deletedVersion: versionSchema.optional(),
}

const createChangeSchema = z.discriminatedUnion('type', [
  z.object({ ...createBase, type: z.literal('person'), record: contents.person }),
  z.object({ ...createBase, type: z.literal('family'), record: contents.family }),
  z.object({ ...createBase, type: z.literal('source'), record: contents.source }),
  z.object({ ...createBase, type: z.literal('media'), record: contents.media }),
])

const updateChangeSchema = z.discriminatedUnion('type', [
  z.object({
    action: z.literal('update'),
    type: z.literal('person'),
    version: versionSchema,
    record: contents.person,
  }),
  z.object({
    action: z.literal('update'),
    type: z.literal('family'),
    version: versionSchema,
    record: contents.family,
  }),
  z.object({
    action: z.literal('update'),
    type: z.literal('source'),
    version: versionSchema,
    record: contents.source,
  }),
  z.object({
    action: z.literal('update'),
    type: z.literal('media'),
    version: versionSchema,
    record: contents.media,
  }),
])

const deleteChangeSchema = z.object({
  action: z.literal('delete'),
  type: z.enum(RECORD_TYPES),
  id: recordIdSchema,
  version: versionSchema,
})

export const changeSchema = z.discriminatedUnion('action', [
  createChangeSchema,
  updateChangeSchema,
  deleteChangeSchema,
])

/**
 * What the changes are for: a whole entry undone, one record restored to a version an entry
 * holds (#198), or one person merged into another (#201). It labels the history entry; the
 * changes themselves say what to write.
 */
export const changeAboutSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('undo'), entryId: z.uuid() }),
  z.strictObject({
    kind: z.literal('restore'),
    entryId: z.uuid(),
    type: z.enum(RECORD_TYPES),
    id: recordIdSchema,
  }),
  z.strictObject({ kind: z.literal('merge'), kept: recordIdSchema, merged: recordIdSchema }),
])

export const changesRequestSchema = z.object({
  changes: z.array(changeSchema).min(1).max(MAX_CHANGES),
  about: changeAboutSchema.optional(),
})

export const changesResponseSchema = z.object({
  treeVersion: z.number().int().min(0),
  /** The history entry that recorded the changes (#195). */
  entryId: z.uuid().optional(),
  /** Every record created, updated or deleted, the server's cascades included. */
  records: z.array(
    z.union([
      z.object({ type: z.enum(RECORD_TYPES), id: recordIdSchema, version: versionSchema }),
      z.object({ type: z.enum(RECORD_TYPES), id: recordIdSchema, deleted: z.literal(true) }),
    ]),
  ),
})

export type ChangeAbout = z.infer<typeof changeAboutSchema>
export type Change = z.infer<typeof changeSchema>
export type ChangesRequest = z.infer<typeof changesRequestSchema>
export type ChangesResponse = z.infer<typeof changesResponseSchema>

type Path = (string | number)[]

/** A Zod issue as the API reports it: path and code, and only the schema's own messages. */
function toIssue(issue: z.core.$ZodIssue, prefix: Path): ValidationIssue {
  const path = [...prefix, ...issue.path.filter((part) => typeof part !== 'symbol')]
  // Built-in messages are generic; custom ones are the schema's own fixed text.
  return issue.code === 'custom'
    ? { path, code: issue.code, message: issue.message }
    : { path, code: issue.code }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Fields in `input` that parsing dropped, at any depth: Zod strips unknown fields, and the API
 * refuses them. Each is reported at the path of the object holding it, without its name,
 * which a client could fill with anything.
 */
function unknownFields(input: unknown, parsed: unknown, path: Path): ValidationIssue[] {
  if (Array.isArray(input) && Array.isArray(parsed)) {
    return input.flatMap((item, index) => unknownFields(item, parsed[index], [...path, index]))
  }
  if (!isPlainObject(input) || !isPlainObject(parsed)) return []
  const issues: ValidationIssue[] = []
  if (Object.keys(input).some((key) => input[key] !== undefined && !(key in parsed))) {
    issues.push({ path, code: 'unrecognized_keys' })
  }
  for (const key of Object.keys(parsed)) {
    issues.push(...unknownFields(input[key], parsed[key], [...path, key]))
  }
  return issues
}

const envelopeSchema = z.object({
  changes: z.array(z.unknown()).min(1).max(MAX_CHANGES),
  about: changeAboutSchema.optional(),
})

export type ParsedChanges =
  { success: true; data: ChangesRequest } | { success: false; issues: ValidationIssue[] }

/**
 * Checks a changes request, reporting every problem by path and code, never by value: each
 * change against its schema, unknown fields at any depth, and a record named twice.
 */
export function parseChangesRequest(body: unknown): ParsedChanges {
  const envelope = envelopeSchema.safeParse(body)
  if (!envelope.success) {
    return { success: false, issues: envelope.error.issues.map((issue) => toIssue(issue, [])) }
  }

  const issues: ValidationIssue[] = []
  if (
    isPlainObject(body) &&
    Object.keys(body).some((key) => key !== 'changes' && key !== 'about')
  ) {
    issues.push({ path: [], code: 'unrecognized_keys' })
  }

  const changes: Change[] = []
  const seen = new Set<string>()
  envelope.data.changes.forEach((input, index) => {
    const prefix = ['changes', index]
    const parsed = changeSchema.safeParse(input)
    if (!parsed.success) {
      issues.push(...parsed.error.issues.map((issue) => toIssue(issue, prefix)))
      return
    }
    issues.push(...unknownFields(input, parsed.data, prefix))
    const change = parsed.data
    const key = `${change.type}#${change.action === 'delete' ? change.id : change.record.id}`
    if (seen.has(key)) {
      issues.push({
        path: prefix,
        code: 'custom',
        message: 'This record is already in the request',
      })
    }
    seen.add(key)
    changes.push(change)
  })

  if (issues.length > 0) return { success: false, issues }
  const { about } = envelope.data
  return { success: true, data: { changes, ...(about && { about }) } }
}
