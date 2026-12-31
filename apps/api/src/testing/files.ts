import { randomUUID } from 'node:crypto'
import { FILE_VERSIONS, type FileVersion, type Media } from '@dendrogeny/domain'
import { DeleteCommand, GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb'
import type { LocalTable } from '../local/app.ts'
import type { LocalBucketFiles } from '../local/bucket.ts'
import type { Unversioned } from '../records/repository.ts'

// Checked files, as `POST /files/:id/check` will leave them (ADR 0015, #235).

const DAY_SECONDS = 24 * 60 * 60
const nowSeconds = () => Math.floor(Date.now() / 1000)

/** A made-up photo's record, whose file isn't in any tree until `addFile` puts it there. */
export function newPhoto(details: Partial<Media> = {}): Unversioned<Media> {
  return {
    id: randomUUID(),
    fileId: randomUUID(),
    format: 'jpeg',
    size: 1_000,
    width: 20,
    height: 10,
    ...details,
  }
}

const keyOf = (treeId: string, fileId: string) => ({
  PK: `TREE#${treeId}`,
  SK: `FILE#${fileId}`,
})

/**
 * Says the photo's file was checked, and is kept for a day unless a change uses it. `total` is
 * what it takes up with its smaller versions.
 */
export async function addFile(
  table: LocalTable,
  treeId: string,
  {
    fileId,
    format,
    size,
    total = size,
  }: Pick<Media, 'fileId' | 'format' | 'size'> & { total?: number },
  expiresIn = DAY_SECONDS,
): Promise<void> {
  await table.client.send(
    new PutCommand({
      TableName: table.tableName,
      Item: {
        ...keyOf(treeId, fileId),
        fileId,
        format,
        size,
        total,
        ttl: nowSeconds() + expiresIn,
      },
    }),
  )
}

/** Whether the file is there, and in how many days it goes: undefined while it's in use. */
export async function fileState(
  table: LocalTable,
  treeId: string,
  fileId: string,
): Promise<{ exists: boolean; days?: number }> {
  const { Item } = await table.client.send(
    new GetCommand({
      TableName: table.tableName,
      Key: keyOf(treeId, fileId),
      ConsistentRead: true,
    }),
  )
  if (!Item) return { exists: false }
  if (Item.ttl === undefined) return { exists: true }
  return { exists: true, days: Math.round((Number(Item.ttl) - nowSeconds()) / DAY_SECONDS) }
}

/** The key of one version of a kept file in the media bucket. */
export const keptKey = (treeId: string, fileId: string, version: FileVersion) =>
  `trees/${treeId}/${fileId}/${version}`

/**
 * A file as a check leaves it, item and stored versions, whose bytes are its own. It's kept for
 * a day unless a change uses it.
 */
export async function storeFile(
  table: LocalTable,
  mediaFiles: LocalBucketFiles,
  treeId: string,
  file: Pick<Media, 'fileId' | 'format' | 'size'>,
): Promise<void> {
  await addFile(table, treeId, file)
  const versions = file.format === 'pdf' ? (['original'] as const) : FILE_VERSIONS
  for (const version of versions) {
    const bytes = new TextEncoder().encode(`${file.fileId} ${version}`)
    const contentType = file.format === 'pdf' ? 'application/pdf' : `image/${file.format}`
    mediaFiles.set(keptKey(treeId, file.fileId, version), { bytes, contentType })
  }
}

/** Which versions of a file are stored. */
export const storedVersions = (mediaFiles: LocalBucketFiles, treeId: string, fileId: string) =>
  FILE_VERSIONS.filter((version) => mediaFiles.has(keptKey(treeId, fileId, version)))

/** Deletes the file's item, as the table does once its time is up. */
export async function expireFile(table: LocalTable, treeId: string, fileId: string): Promise<void> {
  await table.client.send(
    new DeleteCommand({ TableName: table.tableName, Key: keyOf(treeId, fileId) }),
  )
}
