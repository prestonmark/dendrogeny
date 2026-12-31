import { recordIdSchema } from '@dendrogeny/domain'
import { z } from 'zod'

/** What the API sends the import function to run a clone: IDs only, never a tree's name. */
export const cloneRequestSchema = z.strictObject({
  /** The new tree, which holds the job. The job says which tree to copy. */
  treeId: z.string().min(1),
  cloneId: recordIdSchema,
})

export type CloneRequest = z.infer<typeof cloneRequestSchema>

/** The clone to run, or undefined for any other event, such as an upload from S3. */
export function cloneRequestFromEvent(event: unknown): CloneRequest | undefined {
  const parsed = cloneRequestSchema.safeParse(event)
  return parsed.success ? parsed.data : undefined
}
