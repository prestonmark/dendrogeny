import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'

/** Uploaded files in the transfers bucket, as the import function reads them. */
export interface UploadStore {
  read(key: string): Promise<Uint8Array>
  /** Deletes the file; deleting one that has gone is not an error. */
  delete(key: string): Promise<void>
}

/** Files the app itself keeps there for a merged import (ADR 0014), compressed with gzip. */
export interface ImportFileStore extends UploadStore {
  save(key: string, gzipped: Uint8Array, contentType: string): Promise<void>
}

/** The same, as the API uses it, which also gives the owner a link to the proposal. */
export interface ProposalStore extends ImportFileStore {
  /** A GET link for the key alone, working for `expiresInSeconds`. */
  signDownload(key: string, expiresInSeconds: number): Promise<string>
}

/**
 * The keys of what a merged import keeps while it's reviewed, under proposals/, which the
 * bucket's rules delete after a week. Only IDs, as for uploads.
 */
export function proposalKeys(treeId: string, importId: string) {
  const start = `proposals/${treeId}/${importId}`
  return {
    /** The uploaded file, to match again and to apply. */
    file: `${start}.ged`,
    /** What the owner reviews. */
    proposal: `${start}.json`,
    /** The matches they accepted. */
    accepted: `${start}.accepted.json`,
  }
}

/** Deletes everything a merged import kept. */
export async function deleteKept(
  files: UploadStore,
  treeId: string,
  importId: string,
): Promise<void> {
  await Promise.all(Object.values(proposalKeys(treeId, importId)).map((key) => files.delete(key)))
}

export function createS3ImportFileStore({
  client,
  bucket,
}: {
  client: S3Client
  bucket: string
}): ProposalStore {
  return {
    async read(key) {
      const { Body } = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }))
      if (!Body) throw new Error('The file has no body')
      return Body.transformToByteArray()
    },
    async delete(key) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }))
    },
    async save(key, gzipped, contentType) {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: gzipped,
          ContentType: contentType,
          // So a browser that follows a link gets the file itself.
          ContentEncoding: 'gzip',
        }),
      )
    },
    signDownload(key, expiresInSeconds) {
      return getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), {
        expiresIn: expiresInSeconds,
      })
    },
  }
}
