import { S3Client } from '@aws-sdk/client-s3'
import { describe, expect, it } from 'vitest'
import { createS3UploadSigner, decodeUploadPolicy } from './uploads.ts'

// Presigned POSTs are signed on this machine, so fake credentials are enough and nothing is
// sent to AWS.
const client = new S3Client({
  region: 'us-east-2',
  credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
})
const signer = createS3UploadSigner({ client, bucket: 'example-transfers' })
const KEY = 'imports/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222'

describe('createS3UploadSigner', () => {
  it("posts to the bucket's regional address, the one the site's CSP allows", async () => {
    const upload = await signer.signImportUpload({
      key: KEY,
      maxBytes: 5000,
      expiresInSeconds: 900,
    })
    expect(upload.url).toBe('https://example-transfers.s3.us-east-2.amazonaws.com/')
  })

  it('limits the upload to the job key, the stated size and the expiry', async () => {
    const before = Date.now()
    const upload = await signer.signImportUpload({
      key: KEY,
      maxBytes: 5000,
      expiresInSeconds: 900,
    })
    const policy = decodeUploadPolicy(upload.fields)

    expect(upload.fields.key).toBe(KEY)
    expect(policy.conditions).toContainEqual({ bucket: 'example-transfers' })
    expect(policy.conditions).toContainEqual({ key: KEY })
    expect(policy.conditions).toContainEqual(['content-length-range', 1, 5000])
    const expires = Date.parse(policy.expiration)
    expect(expires).toBeGreaterThanOrEqual(before + 900_000 - 2000)
    expect(expires).toBeLessThanOrEqual(Date.now() + 900_000 + 2000)
  })

  it('lets the browser set nothing else, such as a file name or content type', async () => {
    const upload = await signer.signImportUpload({
      key: KEY,
      maxBytes: 5000,
      expiresInSeconds: 900,
    })
    const policy = decodeUploadPolicy(upload.fields)
    expect(policy.conditions.filter((condition) => Array.isArray(condition))).toEqual([
      ['content-length-range', 1, 5000],
    ])
    expect(Object.keys(upload.fields).sort()).toEqual(
      [
        'key',
        'bucket',
        'X-Amz-Algorithm',
        'X-Amz-Credential',
        'X-Amz-Date',
        'Policy',
        'X-Amz-Signature',
      ].sort(),
    )
  })
})
