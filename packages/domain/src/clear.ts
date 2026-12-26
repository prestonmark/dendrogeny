import { z } from 'zod'
import { SHORT_TEXT } from './records.ts'

/**
 * `POST /api/trees/:treeId/clear` (ADR 0009): the tree's exact name confirms that the owner
 * means to delete every person, family, source and import in it.
 */
export const clearTreeRequestSchema = z.strictObject({
  confirm: z.string().max(SHORT_TEXT),
})

const countSchema = z.int().min(0)

export const clearTreeResponseSchema = z.object({
  /** The tree's version after clearing, so the web app loads the empty graph. */
  treeVersion: z.int().min(1),
  deleted: z.object({
    people: countSchema,
    families: countSchema,
    sources: countSchema,
    rawRecords: countSchema,
    imports: countSchema,
  }),
})

export type ClearTreeRequest = z.infer<typeof clearTreeRequestSchema>
export type ClearTreeResponse = z.infer<typeof clearTreeResponseSchema>
