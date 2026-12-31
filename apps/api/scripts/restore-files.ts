// Makes the media bucket hold the files a restored table names (ADR 0015). Runs with your own AWS
// credentials: AI sessions use it against dev only, and the owner runs it for prod.
// Run `pnpm restore-files --help` for usage, and see docs/runbooks/restore.md.
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import {
  DeleteObjectsCommand,
  ListBucketsCommand,
  ListObjectVersionsCommand,
  S3Client,
  type ListObjectVersionsCommandOutput,
} from '@aws-sdk/client-s3'
import { DynamoDBDocumentClient, paginateScan } from '@aws-sdk/lib-dynamodb'
import { MEDIA_FORMATS } from '@dendrogeny/domain'
import { z } from 'zod'
import { UsageError } from '../src/invite/args.ts'
import { FILE_PREFIX } from '../src/media/files.ts'
import {
  parseRestoreFilesArgs,
  planFileRestore,
  RESTORE_FILES_USAGE,
  type BucketVersion,
  type NamedFile,
} from '../src/restore/files.ts'

// The project's resources are in us-east-2 (ADR 0007).
const region = process.env.AWS_REGION ?? 'us-east-2'

/** S3's limit on keys in one request. */
const DELETE_LIMIT = 1000

const itemSchema = z.object({
  PK: z.string(),
  fileId: z.string().optional(),
  format: z.enum(MEDIA_FORMATS).optional(),
  ttl: z.number().optional(),
})

/** Something went wrong that the message explains, without naming any file. */
class RestoreFilesError extends Error {
  override name = 'RestoreFilesError'
}

/** The environment's media bucket, whose name ends with the account's ID. */
async function mediaBucket(s3: S3Client, env: string): Promise<string> {
  const prefix = `dendrogeny-${env}-media-`
  const { Buckets = [] } = await s3.send(new ListBucketsCommand({ Prefix: prefix }))
  const [name, ...others] = Buckets.flatMap(({ Name }) => (Name ? [Name] : []))
  if (name === undefined || others.length > 0) {
    throw new RestoreFilesError(`Expected one bucket named ${prefix}*`)
  }
  return name
}

/** Everything the bucket has held under trees/ and still keeps, and the markers of deletions. */
async function listVersions(client: S3Client, bucket: string): Promise<BucketVersion[]> {
  const found: BucketVersion[] = []
  let after: { KeyMarker?: string; VersionIdMarker?: string } | undefined = {}
  while (after !== undefined) {
    const page: ListObjectVersionsCommandOutput = await client.send(
      new ListObjectVersionsCommand({ Bucket: bucket, Prefix: 'trees/', ...after }),
    )
    const lists = [
      { isMarker: false, list: page.Versions ?? [] },
      { isMarker: true, list: page.DeleteMarkers ?? [] },
    ]
    for (const { isMarker, list } of lists) {
      for (const { Key, VersionId, IsLatest = false } of list) {
        if (Key === undefined || VersionId === undefined) continue
        found.push({ key: Key, versionId: VersionId, isLatest: IsLatest, isMarker })
      }
    }
    after = page.IsTruncated
      ? { KeyMarker: page.NextKeyMarker, VersionIdMarker: page.NextVersionIdMarker }
      : undefined
  }
  return found
}

/** The files the table names, without those past their time. */
async function listNamed(client: DynamoDBDocumentClient, table: string): Promise<NamedFile[]> {
  const found: NamedFile[] = []
  const pages = paginateScan(
    { client },
    {
      TableName: table,
      ConsistentRead: true,
      FilterExpression: 'begins_with(PK, :tree) AND begins_with(SK, :file)',
      ProjectionExpression: 'PK, fileId, #format, #ttl',
      ExpressionAttributeNames: { '#format': 'format', '#ttl': 'ttl' },
      ExpressionAttributeValues: { ':tree': 'TREE#', ':file': FILE_PREFIX },
    },
  )
  const now = Date.now() / 1000
  for await (const { Items = [] } of pages) {
    for (const item of Items) {
      const { PK, fileId, format, ttl } = itemSchema.parse(item)
      if (fileId === undefined || (ttl !== undefined && ttl <= now)) continue
      found.push({ treeId: PK.slice('TREE#'.length), fileId, format })
    }
  }
  return found
}

/** Deletes keys, leaving markers, or markers themselves when given their versions. */
async function deleteAll(
  s3: S3Client,
  bucket: string,
  targets: readonly { key: string; versionId?: string }[],
): Promise<void> {
  for (let start = 0; start < targets.length; start += DELETE_LIMIT) {
    const Objects = targets
      .slice(start, start + DELETE_LIMIT)
      .map(({ key, versionId }) => ({ Key: key, ...(versionId && { VersionId: versionId }) }))
    const { Errors = [] } = await s3.send(
      new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects, Quiet: true } }),
    )
    if (Errors.length > 0) {
      throw new RestoreFilesError(
        `S3 refused ${String(Errors.length)} of them. It's safe to run this again.`,
      )
    }
  }
}

async function main(args: string[]): Promise<void> {
  if (args.includes('--help') || args.includes('-h')) {
    console.log(RESTORE_FILES_USAGE)
    return
  }
  const { env, apply } = parseRestoreFilesArgs(args)
  const s3 = new S3Client({ region })
  const table = DynamoDBDocumentClient.from(new DynamoDBClient({ region }))

  const bucket = await mediaBucket(s3, env)
  // The bucket first: a file is named in the table before it's stored, so one added meanwhile
  // is never taken for one that nothing names.
  const versions = await listVersions(s3, bucket)
  const named = await listNamed(table, `dendrogeny-${env}-main`)
  const plan = planFileRestore(named, versions)

  console.log(`Files the ${env} table names: ${String(named.length)}`)
  console.log(`Stored versions to put back: ${String(plan.putBack.length)}`)
  console.log(`Stored versions nothing names, to delete: ${String(plan.extra.length)}`)
  console.log(`Files that can't be put back whole: ${String(plan.missing.length)}`)
  if (!apply) {
    console.log('Nothing was changed. Add --apply to do it.')
    return
  }
  await deleteAll(s3, bucket, plan.putBack)
  await deleteAll(
    s3,
    bucket,
    plan.extra.map((key) => ({ key })),
  )
  console.log('Done.')
}

try {
  await main(process.argv.slice(2))
} catch (error) {
  if (error instanceof UsageError || error instanceof RestoreFilesError) {
    console.error(error.message)
  } else {
    // The error's type only.
    console.error(`Failed: ${error instanceof Error ? error.name : 'unknown error'}`)
  }
  process.exitCode = 1
}
