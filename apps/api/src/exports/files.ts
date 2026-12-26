import { GetObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { contentDisposition } from './names.ts'

/** Where exports are saved, and how their download links are made. */
export interface ExportStore {
  /** Saves the file, naming the download `fileName` (in the object, not the link). */
  save(key: string, bytes: Uint8Array, fileName: string): Promise<void>
  /** A GET link for the key alone, working for `expiresInSeconds`. */
  signDownload(key: string, expiresInSeconds: number): Promise<string>
}

export interface S3ExportStoreOptions {
  client: S3Client
  bucket: string
}

/** Exports in the transfers bucket under exports/, which its lifecycle deletes after a day. */
export function createS3ExportStore({ client, bucket }: S3ExportStoreOptions): ExportStore {
  return {
    async save(key, bytes, fileName) {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: bytes,
          // GEDCOM 5.5.1 has no registered type; the disposition makes browsers save it.
          ContentType: 'text/plain; charset=utf-8',
          ContentDisposition: contentDisposition(fileName),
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
