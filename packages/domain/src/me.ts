import { z } from 'zod'
import { displayNameValueSchema } from './display-name.ts'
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
 * Response of GET /api/me. Holds no email: the web app reads it from its own ID token. The
 * name is the display name the person set on the site (#171), never one from Google.
 */
export const meSchema = z.object({
  userId: z.string().min(1),
  trees: z.array(treeSummarySchema),
  /** Present only for the site's admin (ADR 0012), who is never a member of a tree by it. */
  admin: z.literal(true).optional(),
  /** The caller's own display name, when they've set one (#171). */
  name: displayNameValueSchema.optional(),
})

export type Me = z.infer<typeof meSchema>
