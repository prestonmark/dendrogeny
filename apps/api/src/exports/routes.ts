import { randomUUID } from 'node:crypto'
import type { ExportResponse } from '@dendrogeny/domain'
import { writeGedcom } from '@dendrogeny/gedcom'
import { Hono } from 'hono'
import type { AuthEnv, createAuth } from '../auth/middleware.ts'
import { summaryEntry } from '../history/summary.ts'
import type { HistoryRepository } from '../history/repository.ts'
import type { RecordRepository } from '../records/repository.ts'
import type { TreeRepository } from '../trees/repository.ts'
import type { ExportStore } from './files.ts'
import { exportFileName } from './names.ts'
import { treeToWrite } from './tree.ts'

/** How long a download link works (ADR 0009). */
export const DOWNLOAD_LINK_SECONDS = 15 * 60

export interface ExportRouteOptions {
  records: RecordRepository
  trees: TreeRepository
  store: ExportStore
  /** Where each download is recorded (#209). */
  history: HistoryRepository
}

/**
 * `POST /trees/:treeId/exports`: the whole tree as GEDCOM 5.5.1, for any member, who can see
 * everything in it already (ADR 0009). It names photos and documents, without their files (#244). The file goes through S3 because Lambda responses are
 * capped at 6 MB. It runs within the request: 10,000 people take a few seconds. Each download
 * is recorded in the tree's history (#209).
 */
export function exportRoutes(
  { records, trees, store, history }: ExportRouteOptions,
  auth: ReturnType<typeof createAuth>,
) {
  const routes = new Hono<AuthEnv>()

  routes.post('/trees/:treeId/exports', auth.requireRole('viewer'), async (c) => {
    const treeId = c.req.param('treeId')
    const started = new Date()
    const tree = await trees.getTree(treeId)
    if (!tree) return c.json({ error: 'not_found' }, 404)

    const [people, families, sources, rawRecords, media] = await Promise.all([
      records.list(treeId, 'person'),
      records.list(treeId, 'family'),
      records.list(treeId, 'source'),
      records.listRawRecords(treeId),
      records.list(treeId, 'media'),
    ])
    const bytes = writeGedcom(treeToWrite({ people, families, sources, rawRecords, media }))

    // The key holds only IDs; the file's name travels in the object, not the link.
    const exportId = randomUUID()
    const key = `exports/${treeId}/${exportId}.ged`
    const fileName = exportFileName(tree.name, started)
    await store.save(key, bytes, fileName)
    // Recorded before the link is given, so no download goes unrecorded (#209).
    await history.add(
      treeId,
      summaryEntry({ userId: c.var.userId }, { kind: 'download' }, new Date()),
    )
    const url = await store.signDownload(key, DOWNLOAD_LINK_SECONDS)

    console.info(
      JSON.stringify({
        level: 'info',
        event: 'tree_exported',
        treeId,
        exportId,
        counts: {
          people: people.length,
          families: families.length,
          sources: sources.length,
          rawRecords: rawRecords.length,
          media: media.length,
        },
        bytes: bytes.length,
        durationMs: Date.now() - started.getTime(),
      }),
    )
    const expiresAt = new Date(started.getTime() + DOWNLOAD_LINK_SECONDS * 1000).toISOString()
    const response: ExportResponse = { exportId, url, fileName, expiresAt }
    return c.json(response)
  })

  return routes
}
