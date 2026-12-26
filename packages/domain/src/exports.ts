import { z } from 'zod'
import { recordIdSchema } from './records.ts'

/**
 * `POST /api/trees/:treeId/exports` (ADR 0009): the tree written as GEDCOM 5.5.1, saved for a
 * day, with a short-lived link to download it.
 */
export const exportResponseSchema = z.object({
  exportId: recordIdSchema,
  /** A presigned GET link for this export alone. */
  url: z.url(),
  /** The name the download is saved under: the tree's name and the date. */
  fileName: z.string().min(1),
  /** When the link stops working. */
  expiresAt: z.iso.datetime(),
})

export type ExportResponse = z.infer<typeof exportResponseSchema>
