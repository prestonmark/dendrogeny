import { z } from 'zod'
import { importUploadSchema } from './imports.ts'
import { MAX_FILE_BYTES, MAX_MAIN_PHOTO_BYTES, MEDIA_FORMATS, recordIdSchema } from './records.ts'

/*
 * Uploading and viewing photos and PDFs (ADR 0015):
 *
 *   POST /api/trees/:treeId/files                 links to upload a file's versions
 *   POST /api/trees/:treeId/files/:fileId/check   keeps what was uploaded, or refuses it
 *   POST /api/trees/:treeId/file-links            links to view files
 */

/** What's kept of a photo. A PDF has only its original. */
export const FILE_VERSIONS = ['original', 'preview', 'small'] as const

/** The most each version may be: the smaller ones are for a screen, and for lists. */
export const FILE_VERSION_LIMITS = {
  original: { bytes: MAX_FILE_BYTES },
  preview: { bytes: 5_000_000, pixels: 2048 },
  small: { bytes: MAX_MAIN_PHOTO_BYTES, pixels: 400 },
} as const satisfies Record<FileVersion, { bytes: number; pixels?: number }>

/** The most a tree's files may take up, counting every version. */
export const MAX_TREE_FILE_BYTES = 5_000_000_000

/** The most files one request may ask for links to. */
export const MAX_FILE_LINKS = 100

/**
 * Why an uploaded file isn't kept. not_supported: it isn't a whole JPEG, PNG, WebP or PDF, or a
 * smaller version isn't a photo. hidden_details: a photo holds more than its picture, which way
 * up it is, when it was taken and its color profile, such as a location. too_large: a smaller
 * version has too many pixels.
 */
export const FILE_PROBLEMS = ['not_supported', 'hidden_details', 'too_large'] as const

const sizeOf = (version: FileVersion) =>
  z.number().int().min(1).max(FILE_VERSION_LIMITS[version].bytes)

/** The size in bytes of each version, which its link allows and no more. */
export const startFileUploadRequestSchema = z
  .object({
    format: z.enum(MEDIA_FORMATS),
    sizes: z.object({
      original: sizeOf('original'),
      preview: sizeOf('preview').optional(),
      small: sizeOf('small').optional(),
    }),
  })
  .superRefine(({ format, sizes }, context) => {
    for (const version of ['preview', 'small'] as const) {
      if ((sizes[version] === undefined) !== (format === 'pdf')) {
        const message = 'A photo needs a preview and a small version, and a PDF has neither'
        context.addIssue({ code: 'custom', message, path: ['sizes', version] })
      }
    }
  })

export const startFileUploadResponseSchema = z.object({
  fileId: recordIdSchema,
  uploads: z.object({
    original: importUploadSchema,
    preview: importUploadSchema.optional(),
    small: importUploadSchema.optional(),
  }),
  /** When the upload links stop working. */
  expiresAt: z.iso.datetime(),
})

/** A file that passed its check, with what a media record must say about it. */
export const checkedFileSchema = z.object({
  fileId: recordIdSchema,
  format: z.enum(MEDIA_FORMATS),
  size: z.number().int().min(1).max(MAX_FILE_BYTES),
})

const fileVersionSchema = z.object({ fileId: recordIdSchema, version: z.enum(FILE_VERSIONS) })

export const fileLinksRequestSchema = z.object({
  files: z.array(fileVersionSchema).min(1).max(MAX_FILE_LINKS),
})

/** Files the tree doesn't have are left out. */
export const fileLinksResponseSchema = z.object({
  links: z.array(fileVersionSchema.extend({ url: z.url() })),
  /** When the links stop working. */
  expiresAt: z.iso.datetime(),
})

export type FileVersion = (typeof FILE_VERSIONS)[number]
export type FileProblem = (typeof FILE_PROBLEMS)[number]
export type StartFileUploadRequest = z.infer<typeof startFileUploadRequestSchema>
export type StartFileUploadResponse = z.infer<typeof startFileUploadResponseSchema>
export type CheckedFileDetails = z.infer<typeof checkedFileSchema>
export type FileLinksRequest = z.infer<typeof fileLinksRequestSchema>
export type FileLinksResponse = z.infer<typeof fileLinksResponseSchema>
