import { S3Client } from '@aws-sdk/client-s3'
import { describe, expect, it } from 'vitest'
import { decodeUploadPolicy } from '../imports/uploads.ts'
import { createS3MediaStorage } from './storage.ts'

// Links to the media bucket (ADR 0015). They're signed on this machine, so fake credentials are
// enough and nothing is sent to AWS.
const storage = createS3MediaStorage({
  client: new S3Client({
    region: 'us-east-2',
    credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
  }),
  bucket: 'example-media',
})
const file = {
  treeId: '11111111-1111-4111-8111-111111111111',
  fileId: '22222222-2222-7222-8222-222222222222',
  version: 'preview',
} as const
/** The bucket's own address, the only one the site's content security policy allows. */
const ADDRESS = 'https://example-media.s3.us-east-2.amazonaws.com/'

describe('createS3MediaStorage', () => {
  it('limits an upload to its own key, size and time, and lets the browser set nothing else', async () => {
    const before = Date.now()
    const { url, fields } = await storage.signUpload(file, 5_000, 900)
    expect(url).toBe(ADDRESS)
    const policy = decodeUploadPolicy(fields)
    expect(fields.key).toBe(`uploads/${file.treeId}/${file.fileId}/preview`)
    expect(policy.conditions).toContainEqual({ key: fields.key })
    expect(policy.conditions.filter((condition) => Array.isArray(condition))).toEqual([
      ['content-length-range', 1, 5_000],
    ])
    expect(Math.abs(Date.parse(policy.expiration) - before - 900_000)).toBeLessThan(5_000)
  })

  it('gives a link to one kept file, for a time, that asks browsers not to keep it', async () => {
    const url = new URL(await storage.signView(file, 900))
    expect(`${url.origin}${url.pathname}`).toBe(
      `${ADDRESS}trees/${file.treeId}/${file.fileId}/preview`,
    )
    expect(url.searchParams.get('X-Amz-Expires')).toBe('900')
    expect(url.searchParams.get('response-cache-control')).toBe('no-store')
  })
})
