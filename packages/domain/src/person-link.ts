import { z } from 'zod'
import { recordIdSchema } from './records.ts'

/**
 * `PUT /api/trees/:treeId/home-person` and `PUT /api/trees/:treeId/my-person` (ADR 0010):
 * a person in the tree to link, or null to clear the link. The answer is what was stored.
 */
export const personLinkSchema = z.strictObject({ personId: recordIdSchema.nullable() })

export type PersonLink = z.infer<typeof personLinkSchema>
