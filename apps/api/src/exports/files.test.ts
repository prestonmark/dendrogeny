import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { describe, expect, it, vi } from 'vitest'
import { createS3ExportStore } from './files.ts'

// Download links are signed on this machine, so fake credentials are enough and nothing is
// sent to AWS.
const client = new S3Client({
  region: 'us-east-2',
  credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
})
const KEY = 'exports/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222.ged'

describe('createS3ExportStore', () => {
  it('saves the file under its key, naming the download in Content-Disposition', async () => {
    const send = vi.fn(() => Promise.resolve({}))
    const store = createS3ExportStore({
      client: { send } as unknown as S3Client,
      bucket: 'example-transfers',
    })
    const bytes = new TextEncoder().encode('0 HEAD\n0 TRLR\n')
    await store.save(KEY, bytes, 'Test tree 2026-12-26.ged')

    expect(send).toHaveBeenCalledTimes(1)
    const command = (send.mock.calls[0] as unknown[])[0]
    expect(command).toBeInstanceOf(PutObjectCommand)
    expect((command as PutObjectCommand).input).toEqual({
      Bucket: 'example-transfers',
      Key: KEY,
      Body: bytes,
      ContentType: 'text/plain; charset=utf-8',
      ContentDisposition: `attachment; filename="Test tree 2026-12-26.ged"; filename*=UTF-8''Test%20tree%202026-12-26.ged`,
    })
  })

  it('signs a GET link for that key alone, expiring after the given time', async () => {
    const store = createS3ExportStore({ client, bucket: 'example-transfers' })
    const url = new URL(await store.signDownload(KEY, 900))

    expect(url.origin).toBe('https://example-transfers.s3.us-east-2.amazonaws.com')
    expect(url.pathname).toBe(`/${KEY}`)
    expect(url.searchParams.get('X-Amz-Expires')).toBe('900')
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('host')
    // The file name travels in the stored object, not the link.
    expect(url.search).not.toContain('Test')
    expect(url.search).not.toContain('response-content')
  })
})
