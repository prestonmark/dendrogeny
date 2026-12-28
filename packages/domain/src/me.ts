import { z } from 'zod'
import { recordIdSchema } from './records.ts'
import { roleSchema } from './roles.ts'

/**
 * A tree the signed-in user belongs to, with their role in it, and where its pages start
 * (ADR 0010). Each link is left out when unset, and may name someone since deleted.
 */
export const treeSummarySchema = z.object({
  treeId: z.string().min(1),
  name: z.string(),
  role: roleSchema,
  /** The tree's home person, which the owner chooses. */
  homePersonId: recordIdSchema.optional(),
  /** The person the signed-in user says they are ("This is me"), for them alone. */
  personId: recordIdSchema.optional(),
})

export type TreeSummary = z.infer<typeof treeSummarySchema>

/**
 * Response of GET /api/me. Holds no email or name: the web app reads those from its own
 * ID token, so the API never handles them.
 */
export const meSchema = z.object({
  userId: z.string().min(1),
  trees: z.array(treeSummarySchema),
  /** Present only for the site's admin (ADR 0012), who is never a member of a tree by it. */
  admin: z.literal(true).optional(),
})

export type Me = z.infer<typeof meSchema>
