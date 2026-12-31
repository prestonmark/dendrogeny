import {
  CopyObjectCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { describe, expect, it } from 'vitest'
import { localBucketClient, type LocalBucketFiles } from './bucket.ts'

// The local server's stand-in for a bucket, which takes the commands the real code sends (#234).

const signer = new S3Client({
  region: 'us-east-2',
  credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
})
const at = { Bucket: 'local-transfers', Key: 'exports/a.ged' }

describe('localBucketClient', () => {
  it('keeps a file with its headers, gives it back, and deletes it', async () => {
    const files: LocalBucketFiles = new Map()
    const client = localBucketClient(signer, files)
    const Body = new TextEncoder().encode('0 HEAD')
    const headers = {
      ContentType: 'text/plain',
      ContentEncoding: 'gzip',
      ContentDisposition: 'attachment',
    }
    await client.send(new PutObjectCommand({ ...at, ...headers, Body }))

    expect([...files.keys()]).toEqual([at.Key])
    const found = await client.send(new GetObjectCommand(at))
    expect(found).toMatchObject(headers)
    expect(await found.Body?.transformToByteArray()).toEqual(Body)

    await client.send(new DeleteObjectCommand(at))
    expect(files.size).toBe(0)
    // Deleting a file that has gone is no error, as in S3.
    await client.send(new DeleteObjectCommand(at))
  })

  it('copies a file with its headers inside the bucket, and deletes several at once (#236)', async () => {
    const files: LocalBucketFiles = new Map()
    const client = localBucketClient(signer, files)
    const file = { bytes: new TextEncoder().encode('0 HEAD'), contentType: 'text/plain' }
    files.set('trees/a/b c', file)
    const CopySource = 'local-transfers/trees/a/b%20c'
    await client.send(new CopyObjectCommand({ ...at, CopySource }))
    expect(files.get(at.Key)).toMatchObject(file)
    await expect(
      client.send(new CopyObjectCommand({ ...at, CopySource: 'local-transfers/none' })),
    ).rejects.toMatchObject({ name: 'NoSuchKey' })

    // As in S3, one that isn't there is no error.
    const Objects = [{ Key: at.Key }, { Key: 'none' }]
    const { Errors } = await client.send(
      new DeleteObjectsCommand({ Bucket: at.Bucket, Delete: { Objects } }),
    )
    expect(Errors ?? []).toEqual([])
    expect([...files.keys()]).toEqual(['trees/a/b c'])
  })

  it("fails to read a file that isn't there, as S3 does", async () => {
    const client = localBucketClient(signer, new Map())
    await expect(client.send(new GetObjectCommand(at))).rejects.toMatchObject({ name: 'NoSuchKey' })
  })

  it('refuses a command it does not stand in for', async () => {
    const client = localBucketClient(signer, new Map())
    const list = new ListObjectsV2Command({ Bucket: at.Bucket })
    await expect(client.send(list)).rejects.toThrow('ListObjectsV2Command')
  })

  it('still signs links', async () => {
    const client = localBucketClient(signer, new Map())
    expect(await getSignedUrl(client, new GetObjectCommand(at))).toContain('X-Amz-Signature=')
  })
})
