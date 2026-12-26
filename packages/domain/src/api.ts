import { z } from 'zod'
import { recordIdSchema } from './records.ts'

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

/** Every API error: a stable code the web app turns into words, with details for some. */
export const apiErrorSchema = z.object({
  error: z.string(),
  issues: z.array(validationIssueSchema).optional(),
})

/** One source in the list for choosing a citation's source. */
export const sourceSummarySchema = z.object({ id: recordIdSchema, title: z.string() })

/** `GET /api/trees/:treeId/sources`: every source, by title. */
export const sourceListSchema = z.object({ sources: z.array(sourceSummarySchema) })

export type ValidationIssue = z.infer<typeof validationIssueSchema>
export type ApiError = z.infer<typeof apiErrorSchema>
export type SourceSummary = z.infer<typeof sourceSummarySchema>
export type SourceList = z.infer<typeof sourceListSchema>
