import { z } from 'zod'
import { recordIdSchema } from './records.ts'

/**
 * Import jobs (ADR 0009): the owner states the file's size, gets a presigned POST to upload
 * it straight to S3, then follows the job until it is done or failed.
 */

/** The largest GEDCOM file accepted for import, in bytes. */
export const MAX_IMPORT_BYTES = 20_000_000

export const IMPORT_STATES = ['waiting', 'running', 'done', 'failed'] as const

/**
 * Why an import failed. not_uploaded and timed_out are reported when a job ran out of time,
 * rather than stored.
 */
export const IMPORT_FAILURES = [
  'unreadable_file',
  'unsupported_encoding',
  'tree_not_empty',
  'file_too_large',
  'record_too_large',
  'not_uploaded',
  'timed_out',
  'internal_error',
] as const

/** `POST /api/trees/:treeId/imports`: only the size. A file name could name a family. */
export const startImportRequestSchema = z.strictObject({
  size: z.int().min(1).max(MAX_IMPORT_BYTES),
})

/** A presigned POST: send `fields`, then the file, as multipart form data to `url`. */
export const importUploadSchema = z.object({
  url: z.url(),
  fields: z.record(z.string(), z.string()),
})

export const startImportResponseSchema = z.object({
  importId: recordIdSchema,
  upload: importUploadSchema,
  /** When the upload link stops working. */
  expiresAt: z.iso.datetime(),
})

const countSchema = z.int().min(0)

/** A code with how often it came up, and the first few line numbers. */
const codeCountSchema = z.object({
  code: z.string(),
  count: countSchema,
  lineNumbers: z.array(countSchema),
})

/**
 * What an import did, as `packages/gedcom` reports it: counts, tags, codes and line numbers
 * only, never text from the file, so it is safe to store and show (ADR 0005).
 */
export const importReportSchema = z.object({
  counts: z.object({
    people: countSchema,
    families: countSchema,
    sources: countSchema,
    citations: countSchema,
    notes: countSchema,
  }),
  unusedSharedNotes: countSchema,
  restrictedRecords: countSchema,
  droppedChangeStamps: countSchema,
  keptRaw: z.array(z.object({ tag: z.string(), count: countSchema })),
  warnings: z.array(codeCountSchema),
  problems: z.array(codeCountSchema),
})

const jobBase = { id: recordIdSchema, createdAt: z.iso.datetime() }

/** `GET /api/trees/:treeId/imports/:importId`: the job's state, by state. */
export const importJobSchema = z.discriminatedUnion('state', [
  z.object({ ...jobBase, state: z.literal('waiting'), uploadExpiresAt: z.iso.datetime() }),
  z.object({ ...jobBase, state: z.literal('running'), startedAt: z.iso.datetime() }),
  z.object({
    ...jobBase,
    state: z.literal('done'),
    startedAt: z.iso.datetime(),
    finishedAt: z.iso.datetime(),
    report: importReportSchema,
  }),
  z.object({
    ...jobBase,
    state: z.literal('failed'),
    /** Missing when it failed before it started. */
    startedAt: z.iso.datetime().optional(),
    finishedAt: z.iso.datetime(),
    failure: z.enum(IMPORT_FAILURES),
  }),
])

export type ImportState = (typeof IMPORT_STATES)[number]
export type ImportFailure = (typeof IMPORT_FAILURES)[number]
export type StartImportRequest = z.infer<typeof startImportRequestSchema>
export type ImportUpload = z.infer<typeof importUploadSchema>
export type StartImportResponse = z.infer<typeof startImportResponseSchema>
export type ImportJobReport = z.infer<typeof importReportSchema>
export type ImportJob = z.infer<typeof importJobSchema>
