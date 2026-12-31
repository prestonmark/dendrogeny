import { parseArgs } from 'node:util'
import { FILE_VERSIONS, type MediaFormat } from '@dendrogeny/domain'
import { environmentSchema, UsageError, type Environment } from '../invite/args.ts'

/*
 * Making the media bucket match a restored table (ADR 0015, docs/runbooks/restore.md). S3 keeps
 * a deleted file as an old version for 35 days, under a marker that says it was deleted, so a
 * file is put back by removing the marker.
 */

export const RESTORE_FILES_USAGE = `Usage: pnpm restore-files --env <dev|prod> [--apply]

Compares the media bucket with the files the environment's table names, after a restore
(docs/runbooks/restore.md). Without --apply it only counts what it would do. With it, it puts
back files the table names that were deleted in the last 35 days, and deletes files nothing in
the table names, which S3 keeps for 35 days. Uses your own AWS credentials, and prints counts
only.`

export interface RestoreFilesOptions {
  env: Environment
  apply: boolean
}

export function parseRestoreFilesArgs(args: string[]): RestoreFilesOptions {
  let values: { env?: string; apply?: boolean }
  try {
    values = parseArgs({
      args,
      strict: true,
      allowPositionals: false,
      options: { env: { type: 'string' }, apply: { type: 'boolean' } },
    }).values
  } catch (error) {
    throw new UsageError(
      error instanceof Error ? error.message : 'Invalid arguments',
      RESTORE_FILES_USAGE,
    )
  }
  if (values.env === undefined) throw new UsageError('Missing --env', RESTORE_FILES_USAGE)
  const env = environmentSchema.safeParse(values.env)
  if (!env.success) throw new UsageError('--env must be dev or prod', RESTORE_FILES_USAGE)
  return { env: env.data, apply: values.apply === true }
}

/** A file the table names. One whose check hadn't finished has no format. */
export interface NamedFile {
  treeId: string
  fileId: string
  format?: MediaFormat | undefined
}

/** A version of a key the bucket holds, or a marker that it was deleted. */
export interface BucketVersion {
  key: string
  versionId: string
  isLatest: boolean
  isMarker: boolean
}

export interface FileRestorePlan {
  /** The markers to remove, which puts back what each hides. */
  putBack: { key: string; versionId: string }[]
  /** Keys to delete, as nothing in the table names their file. */
  extra: string[]
  /** Files the table names that can't all be put back, as `<treeId>/<fileId>`. */
  missing: string[]
}

const KEPT_KEY = /^trees\/([^/]+\/[^/]+)\/[^/]+$/

/** What makes the bucket hold the files the table names and no others. */
export function planFileRestore(
  named: readonly NamedFile[],
  versions: readonly BucketVersion[],
): FileRestorePlan {
  const byKey = new Map<string, BucketVersion[]>()
  for (const version of versions) {
    const list = byKey.get(version.key)
    if (list) list.push(version)
    else byKey.set(version.key, [version])
  }
  const plan: FileRestorePlan = { putBack: [], extra: [], missing: [] }

  const names = new Set<string>()
  for (const { treeId, fileId, format } of named) {
    const name = `${treeId}/${fileId}`
    names.add(name)
    if (format === undefined) continue
    const wanted = format === 'pdf' ? (['original'] as const) : FILE_VERSIONS
    const held = wanted.map((version) => byKey.get(`trees/${name}/${version}`) ?? [])
    if (held.some((list) => list.every(({ isMarker }) => isMarker))) {
      plan.missing.push(name)
      continue
    }
    for (const list of held) {
      if (!list.some(({ isLatest, isMarker }) => isLatest && isMarker)) continue
      const markers = list.filter(({ isMarker }) => isMarker)
      plan.putBack.push(...markers.map(({ key, versionId }) => ({ key, versionId })))
    }
  }

  for (const [key, list] of byKey) {
    const name = KEPT_KEY.exec(key)?.[1]
    if (name === undefined || names.has(name)) continue
    if (list.some(({ isLatest, isMarker }) => isLatest && !isMarker)) plan.extra.push(key)
  }
  return plan
}
