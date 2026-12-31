import { recordIdSchema } from '@dendrogeny/domain'
import { z } from 'zod'

/** A file uploaded for an import job, from an S3 event. */
export interface Upload {
  treeId: string
  importId: string
  key: string
  /** The object's size in bytes, as S3 reports it. */
  size: number
}

const eventSchema = z.object({
  Records: z.array(
    z.object({
      eventSource: z.string(),
      eventName: z.string().optional(),
      s3: z.object({ object: z.object({ key: z.string(), size: z.number() }) }).optional(),
    }),
  ),
})

/** Decodes a key as S3 event notifications encode it: URL encoding, with + for a space. */
function decodeKey(key: string): string | undefined {
  try {
    return decodeURIComponent(key.replaceAll('+', ' '))
  } catch {
    return undefined
  }
}

/**
 * The import uploads in an S3 event: new objects at `imports/<treeId>/<importId>`. Anything
 * else, such as S3's test event or a key in another form, is left out.
 */
export function uploadsFromEvent(event: unknown): Upload[] {
  const parsed = eventSchema.safeParse(event)
  if (!parsed.success) return []
  return parsed.data.Records.flatMap((record): Upload[] => {
    if (record.eventSource !== 'aws:s3' || !record.s3) return []
    if (!record.eventName?.startsWith('ObjectCreated:')) return []
    const key = decodeKey(record.s3.object.key)
    const [folder, treeId, importId, ...rest] = key?.split('/') ?? []
    if (key === undefined || folder !== 'imports' || rest.length > 0) return []
    if (!recordIdSchema.safeParse(treeId).success) return []
    if (!recordIdSchema.safeParse(importId).success) return []
    return [{ treeId: treeId ?? '', importId: importId ?? '', key, size: record.s3.object.size }]
  })
}

/** What the API sends the import function to match a merged import again, or apply it: IDs only. */
export const importStepRequestSchema = z.strictObject({
  treeId: z.string().min(1),
  importId: recordIdSchema,
  step: z.enum(['match', 'apply']),
})

export type ImportStepRequest = z.infer<typeof importStepRequestSchema>

/** The step to run, or undefined for any other event, such as an upload from S3. */
export function importStepFromEvent(event: unknown): ImportStepRequest | undefined {
  const parsed = importStepRequestSchema.safeParse(event)
  return parsed.success ? parsed.data : undefined
}
