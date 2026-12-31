import { z } from 'zod'
import { FILE_PROBLEMS } from './files.ts'
import { memberSchema } from './members.ts'
import { RECORD_TYPES, recordIdSchema } from './records.ts'

/**
 * Request and response shapes the API and the web app share (ADR 0009), other than the
 * records themselves (`records.ts`) and the graph (`tree-graph.ts`).
 */

/** Where a request failed validation: a field path and a Zod issue code, never the value. */
export const validationIssueSchema = z.object({
  path: z.array(z.union([z.string(), z.number()])),
  code: z.string(),
  /** The schema's own message, which never quotes the request. */
  message: z.string().optional(),
})

/** A record a change couldn't be applied to, because it changed or is missing (ADR 0009). */
export const conflictSchema = z.object({
  type: z.enum(RECORD_TYPES),
  id: recordIdSchema,
  /**
   * changed: its version is no longer the one given. deleted: it has gone. exists: a record to
   * create already exists. missing: a record the change links to doesn't exist in the tree.
   * file_missing: a photo or document has no checked file it can use: it was never checked, has
   * been deleted since, belongs to another, or isn't the format and size given (ADR 0015).
   */
  reason: z.enum(['changed', 'deleted', 'exists', 'missing', 'file_missing']),
  /** The stored version, when there is a stored record. */
  currentVersion: z.number().int().min(1).optional(),
})

/** Every API error: a stable code the web app turns into words, with details for some. */
export const apiErrorSchema = z.object({
  error: z.string(),
  issues: z.array(validationIssueSchema).optional(),
  /** For `conflict`: each record that stopped the change. */
  conflicts: z.array(conflictSchema).optional(),
  /** For `file_refused`: why an uploaded file wasn't kept. */
  reason: z.enum(FILE_PROBLEMS).optional(),
  /** For `record_too_large`: which record. */
  record: z.object({ type: z.enum(RECORD_TYPES), id: recordIdSchema }).optional(),
  /** For `email_failed`: the member, who was added though their email wasn't sent. */
  member: memberSchema.optional(),
  /** For `last_owner`, `confirmation_mismatch` and a busy tree on deleting an account: which trees. */
  trees: z.array(z.string()).optional(),
  /** For `email_failed` on the admin's new tree: the tree, made though the email wasn't sent. */
  tree: z.object({ treeId: z.string().min(1), name: z.string() }).optional(),
})

/** One source in the list for choosing a citation's source. */
export const sourceSummarySchema = z.object({ id: recordIdSchema, title: z.string() })

/** `GET /api/trees/:treeId/sources`: every source, by title. */
export const sourceListSchema = z.object({ sources: z.array(sourceSummarySchema) })

export type ValidationIssue = z.infer<typeof validationIssueSchema>
export type ApiError = z.infer<typeof apiErrorSchema>
export type Conflict = z.infer<typeof conflictSchema>
export type SourceSummary = z.infer<typeof sourceSummarySchema>
export type SourceList = z.infer<typeof sourceListSchema>
