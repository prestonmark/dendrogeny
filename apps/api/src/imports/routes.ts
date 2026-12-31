import { randomUUID } from 'node:crypto'
import {
  recordIdSchema,
  startImportRequestSchema,
  type StartImportResponse,
} from '@dendrogeny/domain'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { AuthEnv, createAuth } from '../auth/middleware.ts'
import type { RecordRepository } from '../records/repository.ts'
import { busyError } from '../running-job.ts'
import type { ImportRepository } from './repository.ts'
import { blocksNewImport, jobAsSeen, UPLOAD_LINK_SECONDS } from './state.ts'
import type { UploadSigner } from './uploads.ts'

/** The start request is only `{ size }`. */
const MAX_BODY_BYTES = 1_000

export interface ImportRouteOptions {
  records: RecordRepository
  imports: ImportRepository
  uploads: UploadSigner
  /** The current time; tests may fix it. */
  now?: () => Date
}

/**
 * Starting an import and following it, for the tree's owner (ADR 0009). The import function
 * (#62) reads the uploaded file and moves the job on.
 */
export function importRoutes(
  { records, imports, uploads, now = () => new Date() }: ImportRouteOptions,
  auth: ReturnType<typeof createAuth>,
) {
  const routes = new Hono<AuthEnv>()

  routes.post(
    '/trees/:treeId/imports',
    auth.requireRole('owner'),
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => c.json({ error: 'request_too_large' }, 413),
    }),
    async (c) => {
      const treeId = c.req.param('treeId')
      let body: unknown
      try {
        body = await c.req.json()
      } catch {
        return c.json(
          { error: 'invalid_request', issues: [{ path: [], code: 'invalid_json' }] },
          400,
        )
      }
      const parsed = startImportRequestSchema.safeParse(body)
      if (!parsed.success) {
        // Paths and codes only: an unknown key's name or a value could be family data.
        const issues = parsed.error.issues.map((issue) => ({
          path: issue.path.filter((part) => typeof part !== 'symbol'),
          code: issue.code,
        }))
        return c.json({ error: 'invalid_request', issues }, 400)
      }
      const { size } = parsed.data

      if ((await records.getTreeVersion(treeId)) === undefined) {
        return c.json({ error: 'not_found' }, 404)
      }
      // A clear may not have deleted everything yet, and the tree will be empty after it. A
      // clone may not have copied anything yet, and the tree won't be. Imports are below.
      const running = await records.runningJob(treeId)
      if (running === 'clear' || running === 'clone') {
        return c.json({ error: busyError(`${running}_running`) }, 409)
      }
      // Imports only go into an empty tree. Two owners starting at once could both pass
      // these checks; the import function checks again and fails with tree_not_empty.
      if (await records.hasRecords(treeId)) return c.json({ error: 'tree_not_empty' }, 409)
      const started = now()
      const jobs = await imports.list(treeId)
      if (jobs.some((job) => blocksNewImport(job, started))) {
        return c.json({ error: 'import_in_progress' }, 409)
      }

      // The key holds only IDs, never the file's name (ADR 0009).
      const importId = randomUUID()
      const expiresAt = new Date(started.getTime() + UPLOAD_LINK_SECONDS * 1000).toISOString()
      // Signed before the job is stored: a job is never left waiting without a link.
      const upload = await uploads.signImportUpload({
        key: `imports/${treeId}/${importId}`,
        maxBytes: size,
        expiresInSeconds: UPLOAD_LINK_SECONDS,
      })
      await imports.create({
        treeId,
        id: importId,
        state: 'waiting',
        createdBy: c.var.userId,
        size,
        createdAt: started.toISOString(),
        uploadExpiresAt: expiresAt,
      })
      console.info(
        JSON.stringify({ level: 'info', event: 'import_started', treeId, importId, size }),
      )

      const response: StartImportResponse = { importId, upload, expiresAt }
      return c.json(response, 201)
    },
  )

  routes.get('/trees/:treeId/imports/:importId', auth.requireRole('owner'), async (c) => {
    const importId = c.req.param('importId')
    if (!recordIdSchema.safeParse(importId).success) {
      return c.json(
        { error: 'invalid_request', issues: [{ path: ['importId'], code: 'invalid_format' }] },
        400,
      )
    }
    const job = await imports.get(c.req.param('treeId'), importId)
    return job ? c.json(jobAsSeen(job, now())) : c.json({ error: 'not_found' }, 404)
  })

  return routes
}
