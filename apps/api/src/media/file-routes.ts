import {
  FILE_VERSIONS,
  FILE_VERSION_LIMITS,
  MAX_TREE_FILE_BYTES,
  checkFile,
  fileLinksRequestSchema,
  recordIdSchema,
  startFileUploadRequestSchema,
  type CheckedFile,
  type CheckedFileDetails,
  type FileLinksResponse,
  type FileProblem,
  type FileVersion,
  type StartFileUploadResponse,
} from '@dendrogeny/domain'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { AuthEnv, createAuth } from '../auth/middleware.ts'
import { newEntryId } from '../history/ids.ts'
import { readBody } from '../trees/route.ts'
import type { FileRepository } from './repository.ts'
import type { MediaStorage } from './storage.ts'

/** How long links to upload and view files work (ADR 0015). */
export const FILE_LINK_SECONDS = 15 * 60

/** Room for links to 100 files, each about 75 bytes. */
const MAX_BODY_BYTES = 20_000

export interface FileRouteOptions {
  files: FileRepository
  storage: MediaStorage
}

/** A version that was uploaded, and what it turned out to be. */
interface Uploaded {
  version: FileVersion
  bytes: Uint8Array
  checked: CheckedFile
}

/** Why a version can't be kept, or undefined when it can. */
function problemWith({ version, checked }: Uploaded): FileProblem | undefined {
  if (!checked.ok) return checked.problem
  if (version === 'original') return undefined
  if (checked.format === 'pdf') return 'not_supported'
  const { pixels } = FILE_VERSION_LIMITS[version]
  return Math.max(checked.width, checked.height) > pixels ? 'too_large' : undefined
}

const linksExpireAt = (from: Date) =>
  new Date(from.getTime() + FILE_LINK_SECONDS * 1000).toISOString()

function log(event: string, details: Record<string, string | number>) {
  console.info(JSON.stringify({ level: 'info', event, ...details }))
}

/**
 * Uploading, checking and viewing photos and PDFs (ADR 0015). Files go between the browser and
 * the media bucket directly, through links that work for 15 minutes. Nothing uploaded can be
 * used or seen until its check has read it here.
 */
export function fileRoutes(
  { files, storage }: FileRouteOptions,
  auth: ReturnType<typeof createAuth>,
) {
  const routes = new Hono<AuthEnv>()
  const limit = bodyLimit({
    maxSize: MAX_BODY_BYTES,
    onError: (c) => c.json({ error: 'request_too_large' }, 413),
  })

  routes.post('/trees/:treeId/files', auth.requireRole('editor'), limit, async (c) => {
    const treeId = c.req.param('treeId')
    const body = await readBody(c, startFileUploadRequestSchema)
    if ('response' in body) return body.response
    const { sizes } = body.data

    // Uploads started at the same time could pass the limit together by a few files.
    const started = new Date()
    const adding = FILE_VERSIONS.reduce((sum, version) => sum + (sizes[version] ?? 0), 0)
    if ((await files.totalBytes(treeId, started)) + adding > MAX_TREE_FILE_BYTES) {
      return c.json({ error: 'storage_full' }, 409)
    }

    // The ID starts with the time, so files sort by when they were added.
    const fileId = newEntryId(started)
    const sign = (version: FileVersion, size: number) =>
      storage.signUpload({ treeId, fileId, version }, size, FILE_LINK_SECONDS)
    const [original, preview, small] = await Promise.all([
      sign('original', sizes.original),
      sizes.preview === undefined ? undefined : sign('preview', sizes.preview),
      sizes.small === undefined ? undefined : sign('small', sizes.small),
    ])
    const response: StartFileUploadResponse = {
      fileId,
      uploads: { original, ...(preview && { preview }), ...(small && { small }) },
      expiresAt: linksExpireAt(started),
    }
    return c.json(response, 201)
  })

  /** Deletes what was uploaded. If that fails, the bucket deletes it itself after a day. */
  async function deleteUploads(treeId: string, fileId: string) {
    const results = await Promise.allSettled(
      FILE_VERSIONS.map((version) => storage.deleteUpload({ treeId, fileId, version })),
    )
    for (const result of results) {
      if (result.status === 'fulfilled') continue
      const errorType = result.reason instanceof Error ? result.reason.name : 'unknown'
      console.warn(
        JSON.stringify({ level: 'warn', event: 'upload_not_deleted', treeId, fileId, errorType }),
      )
    }
  }

  /** The versions uploaded, read and checked, or undefined when some haven't arrived. */
  async function readUploads(treeId: string, fileId: string): Promise<Uploaded[] | undefined> {
    const read = async (version: FileVersion): Promise<Uploaded | undefined> => {
      const bytes = await storage.readUpload({ treeId, fileId, version })
      return bytes && { version, bytes, checked: checkFile(bytes) }
    }
    const [original, preview, small] = await Promise.all(FILE_VERSIONS.map(read))
    if (!original) return undefined
    if (original.checked.ok && original.checked.format === 'pdf') return [original]
    return preview && small && [original, preview, small]
  }

  routes.post('/trees/:treeId/files/:fileId/check', auth.requireRole('editor'), async (c) => {
    const treeId = c.req.param('treeId')
    const fileId = c.req.param('fileId')
    if (!recordIdSchema.safeParse(fileId).success) {
      return c.json(
        { error: 'invalid_request', issues: [{ path: ['fileId'], code: 'invalid_format' }] },
        400,
      )
    }
    const started = new Date()
    // Asked again, as when the first answer was lost. A kept file is never replaced.
    const [known] = await files.getMany(treeId, [fileId], started)
    if (known) return c.json(known)

    const uploads = await readUploads(treeId, fileId)
    if (!uploads) return c.json({ error: 'not_uploaded' }, 409)
    for (const upload of uploads) {
      const reason = problemWith(upload)
      if (reason === undefined) continue
      await deleteUploads(treeId, fileId)
      const { version, bytes } = upload
      log('file_refused', { treeId, fileId, version, reason, size: bytes.length })
      return c.json({ error: 'file_refused', reason }, 422)
    }

    const total = uploads.reduce((sum, { bytes }) => sum + bytes.length, 0)
    if (!(await files.reserve(treeId, fileId, total, started))) {
      // Another check of the same file has just finished.
      const [other] = await files.getMany(treeId, [fileId], started)
      if (!other) throw new Error('A file already kept has gone')
      return c.json(other)
    }
    let file: CheckedFileDetails | undefined
    // Stores the bytes that were checked, not a copy of the upload, which a link that still works
    // could have replaced since.
    await Promise.all(
      uploads.map(async ({ version, bytes, checked }) => {
        if (!checked.ok) return
        if (version === 'original') file = { fileId, format: checked.format, size: bytes.length }
        await storage.keep({ treeId, fileId, version }, checked.format, bytes)
      }),
    )
    if (!file) throw new Error('A checked file has no original')
    if (!(await files.finish(treeId, file))) {
      // Another check of it finished first, and a change already uses it.
      const [other] = await files.getMany(treeId, [fileId], started)
      if (other) return c.json(other)
      // The tree was cleared meanwhile, and what was stored since would be left behind. An item
      // again, which nothing can use, has it deleted in a day.
      await files.reserve(treeId, fileId, total, new Date())
      await deleteUploads(treeId, fileId)
      return c.json({ error: 'not_uploaded' }, 409)
    }
    await deleteUploads(treeId, fileId)
    const { format, size } = file
    const durationMs = Date.now() - started.getTime()
    log('file_kept', { treeId, fileId, format, size, total, durationMs })
    return c.json(file)
  })

  routes.post('/trees/:treeId/file-links', auth.requireRole('viewer'), limit, async (c) => {
    // The links are made from the tree in the address, whose membership was just checked.
    const treeId = c.req.param('treeId')
    const body = await readBody(c, fileLinksRequestSchema)
    if ('response' in body) return body.response

    const started = new Date()
    const wanted = body.data.files
    const found = new Map(
      (
        await files.getMany(
          treeId,
          wanted.map(({ fileId }) => fileId),
          started,
        )
      ).map((file) => [file.fileId, file]),
    )
    const links = await Promise.all(
      wanted
        .filter(({ fileId, version }) => {
          const file = found.get(fileId)
          return file && (version === 'original' || file.format !== 'pdf')
        })
        .map(async ({ fileId, version }) => ({
          fileId,
          version,
          url: await storage.signView({ treeId, fileId, version }, FILE_LINK_SECONDS),
        })),
    )
    const response: FileLinksResponse = { links, expiresAt: linksExpireAt(started) }
    return c.json(response)
  })

  return routes
}
