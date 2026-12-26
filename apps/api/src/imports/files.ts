import { DeleteObjectCommand, GetObjectCommand, type S3Client } from '@aws-sdk/client-s3'

/** Uploaded files in the transfers bucket, as the import function reads them. */
export interface UploadStore {
  read(key: string): Promise<Uint8Array>
  /** Deletes the file; deleting one that has gone is not an error. */
  delete(key: string): Promise<void>
}

export function createS3UploadStore({
  client,
  bucket,
}: {
  client: S3Client
  bucket: string
}): UploadStore {
  return {
    async read(key) {
      const { Body } = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }))
      if (!Body) throw new Error('The upload has no body')
      return Body.transformToByteArray()
    },
    async delete(key) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }))
    },
  }
}
