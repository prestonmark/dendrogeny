import type { S3Client } from '@aws-sdk/client-s3'
import { createPresignedPost } from '@aws-sdk/s3-presigned-post'
import type { ImportUpload } from '@dendrogeny/domain'
import { z } from 'zod'

/** Makes upload links for the transfers bucket, so files never pass through API Gateway. */
export interface UploadSigner {
  /**
   * A presigned POST for exactly one key, from 1 byte to `maxBytes`, working for
   * `expiresInSeconds`. Signed locally with the function's own credentials.
   */
  signImportUpload(options: {
    key: string
    maxBytes: number
    expiresInSeconds: number
  }): Promise<ImportUpload>
}

export interface S3UploadSignerOptions {
  client: S3Client
  bucket: string
}

export function createS3UploadSigner({ client, bucket }: S3UploadSignerOptions): UploadSigner {
  return {
    async signImportUpload({ key, maxBytes, expiresInSeconds }) {
      // Key adds its own exact condition. Nothing else may be set by the browser.
      const { url, fields } = await createPresignedPost(client, {
        Bucket: bucket,
        Key: key,
        Conditions: [['content-length-range', 1, maxBytes]],
        Expires: expiresInSeconds,
      })
      return { url, fields }
    },
  }
}

const policySchema = z.object({
  expiration: z.string(),
  conditions: z.array(z.union([z.record(z.string(), z.string()), z.array(z.unknown())])),
})

/** The signed policy of a presigned POST: its expiry and conditions. For tests and checks. */
export function decodeUploadPolicy(fields: Record<string, string>) {
  const policy = fields.Policy
  if (policy === undefined) throw new Error('The upload has no policy')
  return policySchema.parse(JSON.parse(Buffer.from(policy, 'base64').toString('utf8')))
}
