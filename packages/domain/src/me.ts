import { z } from 'zod'
import { roleSchema } from './roles.ts'

/** A tree the signed-in user belongs to, with their role in it. */
export const treeSummarySchema = z.object({
  treeId: z.string().min(1),
  name: z.string(),
  role: roleSchema,
})

export type TreeSummary = z.infer<typeof treeSummarySchema>

/**
 * Response of GET /api/me. Holds no email or name: the web app reads those from its own
 * ID token, so the API never handles them.
 */
export const meSchema = z.object({
  userId: z.string().min(1),
  trees: z.array(treeSummarySchema),
})

export type Me = z.infer<typeof meSchema>
