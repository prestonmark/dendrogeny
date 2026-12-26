import { recordIdSchema } from '@dendrogeny/domain'
import { z } from 'zod'

/** What the API sends the clear function: IDs only, never the tree's name. */
export const clearRequestSchema = z.strictObject({
  treeId: z.string().min(1),
  clearId: recordIdSchema,
})

export type ClearRequest = z.infer<typeof clearRequestSchema>

/** The clear to run, or undefined for an event the API didn't send. */
export function clearRequestFromEvent(event: unknown): ClearRequest | undefined {
  const parsed = clearRequestSchema.safeParse(event)
  return parsed.success ? parsed.data : undefined
}
