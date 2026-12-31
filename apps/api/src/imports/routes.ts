import { randomUUID } from 'node:crypto'
import { gunzipSync, gzipSync } from 'node:zlib'
import {
  applyImportRequestSchema,
  importProposalSchema,
  recordIdSchema,
  startImportRequestSchema,
  type CurrentImportResponse,
  type ImportJob,
  type StartImportResponse,
} from '@dendrogeny/domain'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { AuthEnv, createAuth } from '../auth/middleware.ts'
import type { RecordRepository } from '../records/repository.ts'
import { busyError } from '../running-job.ts'
import { readBody } from '../trees/route.ts'
import type { ImportStepRequest } from './event.ts'
import { deleteKept, proposalKeys, type ProposalStore } from './files.ts'
import type { ImportRepository, StoredImportJob } from './repository.ts'
import type { ImportStarter } from './starter.ts'
import { blocksNewImport, jobAsSeen, UPLOAD_LINK_SECONDS } from './state.ts'
import type { UploadSigner } from './uploads.ts'

/** The start request is only `{ size, merge }`. */
const MAX_BODY_BYTES = 1_000
/** About 45,000 matches accepted, well inside the 6 MB Lambda takes. */
const MAX_APPLY_BYTES = 4_500_000
/** How long a link to a proposal works: long enough to load it. */
const PROPOSAL_LINK_SECONDS = 15 * 60

export interface ImportRouteOptions {
  records: RecordRepository
  imports: ImportRepository
  uploads: UploadSigner
  /** What a merged import keeps while its owner reviews it (ADR 0014). */
  proposals: ProposalStore
  /** Starts the import function for a merged import's next step. */
  starter: ImportStarter
  /** The current time; tests may fix it. */
  now?: () => Date
}

/**
 * Starting an import and following it, for the tree's owner (ADR 0009). The import function
 * (#62) reads the uploaded file and moves the job on. An import merged into a tree with data
 * waits for the owner to review its matches, then `apply` it, or `rematch` it if the tree has
 * changed since (ADR 0014, #202).
 */
export function importRoutes(
  { records, imports, uploads, proposals, starter, now = () => new Date() }: ImportRouteOptions,
  auth: ReturnType<typeof createAuth>,
) {
  const routes = new Hono<AuthEnv>()

  /** The job a request names, as stored and as it stands, or the response refusing it. */
  async function findJob(c: Context<AuthEnv>) {
    const treeId = c.req.param('treeId') ?? ''
    const importId = c.req.param('importId') ?? ''
    if (!recordIdSchema.safeParse(importId).success) {
      return {
        response: c.json(
          { error: 'invalid_request', issues: [{ path: ['importId'], code: 'invalid_format' }] },
          400,
        ),
      }
    }
    const job = await imports.get(treeId, importId)
    if (!job) return { response: c.json({ error: 'not_found' }, 404) }
    return { treeId, importId, job, seen: jobAsSeen(job, now()) }
  }

  /** Why a merged import can't take its next step, as an error code, or undefined when it can. */
  function refusal(job: StoredImportJob, step: ImportStepRequest['step']): string | undefined {
    const seen = jobAsSeen(job, now())
    if (seen.state === 'review') return undefined
    if (seen.state === 'matching' || seen.state === 'applying') return 'import_in_progress'
    if (seen.state !== 'failed' || !job.merge) return 'not_ready'
    if (seen.failure === 'expired') return 'expired'
    return step === 'match' && seen.failure === 'tree_changed' ? undefined : 'not_ready'
  }

  /**
   * Starts the function for a step, once anything it needs is saved. If that fails nothing will
   * run it, so the job fails too.
   */
  async function startStep(request: ImportStepRequest, save?: () => Promise<void>) {
    const { treeId, importId } = request
    try {
      await save?.()
      await starter.start(request)
    } catch (error) {
      await imports.fail(treeId, importId, 'internal_error', now())
      throw error
    }
  }

  /** The job as its owner sees it, with a link to its proposal while it waits for review. */
  async function shown(job: StoredImportJob): Promise<ImportJob> {
    const seen = jobAsSeen(job, now())
    if (seen.state !== 'review') return seen
    const url = await proposals.signDownload(
      proposalKeys(job.treeId, job.id).proposal,
      PROPOSAL_LINK_SECONDS,
    )
    const expiresAt = new Date(now().getTime() + PROPOSAL_LINK_SECONDS * 1000).toISOString()
    return { ...seen, proposal: { url, expiresAt } }
  }

  async function answer(c: Context<AuthEnv>, treeId: string, importId: string) {
    const job = await imports.get(treeId, importId)
    if (!job) throw new Error('An import just started has gone')
    return c.json(await shown(job), 202)
  }

  routes.post(
    '/trees/:treeId/imports',
    auth.requireRole('owner'),
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => c.json({ error: 'request_too_large' }, 413),
    }),
    async (c) => {
      const treeId = c.req.param('treeId')
      const body = await readBody(c, startImportRequestSchema)
      if ('response' in body) return body.response
      const { size, merge = false } = body.data

      if ((await records.getTreeVersion(treeId)) === undefined) {
        return c.json({ error: 'not_found' }, 404)
      }
      // A clear may not have deleted everything yet, and the tree will be empty after it. A
      // clone may not have copied anything yet, and the tree won't be. Imports are below.
      const running = await records.runningJob(treeId)
      if (running === 'clear' || running === 'clone') {
        return c.json({ error: busyError(`${running}_running`) }, 409)
      }
      // An import goes into an empty tree unless it's to be merged. Two owners starting at once
      // could both pass these checks; the import function checks again and fails with
      // tree_not_empty.
      if (!merge && (await records.hasRecords(treeId)))
        return c.json({ error: 'tree_not_empty' }, 409)
      const started = now()
      const jobs = await imports.list(treeId)
      if (jobs.some((job) => blocksNewImport(job, started))) {
        return c.json({ error: 'import_in_progress' }, 409)
      }

      // One still waiting for review gives way to this one (ADR 0014).
      for (const job of jobs) {
        if (job.state !== 'review') continue
        await imports.fail(treeId, job.id, 'replaced', started)
        await deleteKept(proposals, treeId, job.id)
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
        ...(merge && { merge }),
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

  routes.get('/trees/:treeId/imports', auth.requireRole('owner'), async (c) => {
    const response: CurrentImportResponse = {}
    for (const job of await imports.list(c.req.param('treeId'))) {
      const { id, state, ...seen } = jobAsSeen(job, now())
      if (state !== 'matching' && state !== 'review' && state !== 'applying') continue
      response.current = { id, state, ...('expiresAt' in seen && { expiresAt: seen.expiresAt }) }
    }
    return c.json(response)
  })

  routes.get('/trees/:treeId/imports/:importId', auth.requireRole('owner'), async (c) => {
    const found = await findJob(c)
    return 'response' in found ? found.response : c.json(await shown(found.job))
  })

  routes.post(
    '/trees/:treeId/imports/:importId/apply',
    auth.requireRole('owner'),
    bodyLimit({
      maxSize: MAX_APPLY_BYTES,
      onError: (c) => c.json({ error: 'request_too_large' }, 413),
    }),
    async (c) => {
      const body = await readBody(c, applyImportRequestSchema)
      if ('response' in body) return body.response
      const { treeVersion, accept } = body.data

      const found = await findJob(c)
      if ('response' in found) return found.response
      const { treeId, importId, job } = found
      const refused = refusal(job, 'apply')
      if (refused !== undefined || job.state !== 'review') {
        return c.json({ error: refused ?? 'not_ready' }, 409)
      }
      // Decisions made on another proposal than the latest.
      if (treeVersion !== job.treeVersion) return c.json({ error: 'tree_changed' }, 409)

      // Only pairs the matcher proposed: any other could join strangers, or people from nowhere.
      const keys = proposalKeys(treeId, importId)
      const proposal = importProposalSchema
        .pick({ matches: true })
        .parse(JSON.parse(gunzipSync(await proposals.read(keys.proposal)).toString('utf8')))
      const proposed = new Set(proposal.matches.map(({ file, person }) => `${file} ${person}`))
      const unknown = accept.findIndex(({ file, person }) => !proposed.has(`${file} ${person}`))
      if (unknown !== -1) {
        return c.json(
          {
            error: 'invalid_request',
            issues: [{ path: ['accept', unknown], code: 'not_proposed' }],
          },
          400,
        )
      }

      const outcome = await imports.startApplying(treeId, importId, treeVersion, now())
      if (outcome === 'not_ready' || outcome === 'tree_changed') {
        return c.json({ error: outcome }, 409)
      }
      if (outcome !== 'started') return c.json({ error: busyError(outcome) }, 409)
      console.info(
        JSON.stringify({
          level: 'info',
          event: 'import_applying',
          treeId,
          importId,
          accepted: accept.length,
        }),
      )
      // Saved only now the job is this request's, so another owner's can't replace them.
      await startStep({ treeId, importId, step: 'apply' }, () =>
        proposals.save(
          keys.accepted,
          gzipSync(JSON.stringify({ treeVersion, accept })),
          'application/json',
        ),
      )
      return answer(c, treeId, importId)
    },
  )

  routes.post('/trees/:treeId/imports/:importId/rematch', auth.requireRole('owner'), async (c) => {
    const found = await findJob(c)
    if ('response' in found) return found.response
    const { treeId, importId, job } = found
    const refused = refusal(job, 'match')
    if (refused !== undefined) return c.json({ error: refused }, 409)
    const others = (await imports.list(treeId)).filter(({ id }) => id !== importId)
    if (others.some((other) => blocksNewImport(other, now()))) {
      return c.json({ error: 'import_in_progress' }, 409)
    }
    if (!(await imports.rematch(treeId, importId, now()))) {
      return c.json({ error: 'not_ready' }, 409)
    }
    await startStep({ treeId, importId, step: 'match' })
    return answer(c, treeId, importId)
  })

  return routes
}
