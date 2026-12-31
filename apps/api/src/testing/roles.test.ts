import {
  GetCommand,
  TransactWriteCommand,
  type DynamoDBDocumentClient,
} from '@aws-sdk/lib-dynamodb'
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3'
import { describe, expect, it, vi } from 'vitest'
import {
  actionsOf,
  allowedActions,
  asRole,
  bucketActionsOf,
  bucketGrants,
  s3AsRole,
  TABLE_ROLES,
} from './roles.ts'

// What each function's role allows on the main table, as the integration tests apply it (#230).

const TableName = 'test'
const Key = { PK: 'TREE#1', SK: 'META' }
const get = new GetCommand({ TableName, Key })
const deletion = new TransactWriteCommand({ TransactItems: [{ Delete: { TableName, Key } }] })

describe('the actions a command needs', () => {
  it('needs those of each kind of item in a transaction, once', () => {
    const command = new TransactWriteCommand({
      TransactItems: [
        { Update: { TableName, Key, UpdateExpression: 'REMOVE a' } },
        { Put: { TableName, Item: Key } },
        { Put: { TableName, Item: Key } },
        { ConditionCheck: { TableName, Key, ConditionExpression: 'attribute_exists(PK)' } },
        { Delete: { TableName, Key } },
      ],
    })
    expect(actionsOf(command)).toEqual([
      'dynamodb:UpdateItem',
      'dynamodb:PutItem',
      'dynamodb:ConditionCheckItem',
      'dynamodb:DeleteItem',
    ])
    expect(actionsOf(get)).toEqual(['dynamodb:GetItem'])
  })

  it("refuses to guess for a command it doesn't know", () => {
    expect(() => actionsOf(new Date())).toThrow('Unknown DynamoDB command: Date')
  })
})

describe("a function's role", () => {
  it.each(TABLE_ROLES)('is read from Terraform for the %s function', (role) => {
    const allowed = allowedActions(role)
    expect(allowed).toContain('dynamodb:GetItem')
    // Every function writes history entries or copies.
    expect(allowed).toContain('dynamodb:PutItem')
    // No table management or scans.
    expect(allowed).not.toContain('dynamodb:Scan')
    expect([...allowed].filter((action) => action.endsWith('Table'))).toEqual([])
  })

  it('refuses what the role leaves out, as AWS does, and passes on the rest', async () => {
    const send = vi.fn(() => Promise.resolve({}))
    const client = { send } as unknown as DynamoDBDocumentClient
    // The history function saves copies, and never deletes.
    const history = asRole({ client, tableName: TableName }, 'history')
    await expect(history.client.send(deletion)).rejects.toMatchObject({
      name: 'AccessDeniedException',
      message: "The history function's role is not authorized to perform: dynamodb:DeleteItem",
    })
    expect(send).not.toHaveBeenCalled()
    await history.client.send(get)
    expect(send).toHaveBeenCalledWith(get)
  })
})

// The buckets (ADR 0015, #234): transfers for files on their way in or out, media for a tree's
// photos and documents. Local and real bucket names end the same way, but for the account ID.

const MEDIA = 'dendrogeny-dev-media-123456789012'
const PHOTO = 'trees/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222'

describe('what each role allows in the buckets, read from Terraform', () => {
  const inMedia = (role: (typeof TABLE_ROLES)[number]) =>
    bucketGrants(role)
      .filter(({ bucket }) => bucket === 'media')
      .map(({ prefix, actions }) => [prefix, [...actions].sort()])

  it('lets the API check what is uploaded and keep it, but never delete a kept file', () => {
    expect(inMedia('api')).toEqual([
      ['uploads/', ['s3:DeleteObject', 's3:GetObject', 's3:PutObject']],
      ['trees/', ['s3:GetObject', 's3:PutObject']],
    ])
  })

  it('lets only the history function delete kept files, and never read them', () => {
    expect(inMedia('history')).toEqual([['trees/', ['s3:DeleteObject']]])
  })

  it('lets the import function copy kept files, for clones', () => {
    expect(inMedia('import')).toEqual([['trees/', ['s3:GetObject', 's3:PutObject']]])
  })

  it('gives the clear function no files, as the history function deletes them', () => {
    expect(bucketGrants('clear')).toEqual([])
  })

  it.each(TABLE_ROLES)(
    'gives the %s function nothing on a whole bucket, or old versions',
    (role) => {
      for (const { prefix, actions } of bucketGrants(role)) {
        expect(prefix).toMatch(/^[a-z]+\/$/)
        for (const action of actions) {
          expect(['s3:GetObject', 's3:PutObject', 's3:DeleteObject']).toContain(action)
        }
      }
    },
  )

  it('reads the transfers bucket too', () => {
    expect(bucketGrants('import').filter(({ bucket }) => bucket === 'transfers')).toEqual([
      { bucket: 'transfers', prefix: 'imports/', actions: ['s3:GetObject', 's3:DeleteObject'] },
      {
        bucket: 'transfers',
        prefix: 'proposals/',
        actions: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'],
      },
    ])
  })
})

describe('the bucket actions a command needs', () => {
  const at = { Bucket: MEDIA, Key: `${PHOTO}/original` }

  it('needs one for each file it reads, writes or deletes', () => {
    const needs = (action: string) => [{ action, bucket: 'media', key: at.Key }]
    expect(bucketActionsOf(new GetObjectCommand(at))).toEqual(needs('s3:GetObject'))
    expect(bucketActionsOf(new HeadObjectCommand(at))).toEqual(needs('s3:GetObject'))
    expect(bucketActionsOf(new PutObjectCommand(at))).toEqual(needs('s3:PutObject'))
    expect(bucketActionsOf(new DeleteObjectCommand(at))).toEqual(needs('s3:DeleteObject'))

    const several = new DeleteObjectsCommand({
      Bucket: MEDIA,
      Delete: { Objects: [{ Key: 'trees/a' }, { Key: 'trees/b' }] },
    })
    expect(bucketActionsOf(several)).toEqual([
      { action: 's3:DeleteObject', bucket: 'media', key: 'trees/a' },
      { action: 's3:DeleteObject', bucket: 'media', key: 'trees/b' },
    ])
  })

  it('needs to read what a copy copies, as well as write the copy', () => {
    const copy = new CopyObjectCommand({ ...at, CopySource: `${MEDIA}/uploads/a%20b/original` })
    expect(bucketActionsOf(copy)).toEqual([
      { action: 's3:GetObject', bucket: 'media', key: 'uploads/a b/original' },
      { action: 's3:PutObject', bucket: 'media', key: at.Key },
    ])
  })

  it("knows the local server's buckets, and refuses to guess for anything else", () => {
    const local = new GetObjectCommand({ Bucket: 'local-transfers', Key: 'exports/a.ged' })
    expect(bucketActionsOf(local)).toEqual([
      { action: 's3:GetObject', bucket: 'transfers', key: 'exports/a.ged' },
    ])
    expect(() => bucketActionsOf(new GetObjectCommand({ Bucket: 'web', Key: 'a' }))).toThrow(
      'Unknown bucket: web',
    )
    expect(() => bucketActionsOf(new ListObjectsV2Command({ Bucket: MEDIA }))).toThrow(
      'Unknown S3 command: ListObjectsV2Command',
    )
  })
})

describe("a bucket reached as a function's role", () => {
  it('refuses what the role leaves out, as AWS does, and passes on the rest', async () => {
    const send = vi.fn(() => Promise.resolve({}))
    const client = { send } as unknown as S3Client
    const kept = { Bucket: MEDIA, Key: `${PHOTO}/original` }

    await expect(s3AsRole(client, 'api').send(new DeleteObjectCommand(kept))).rejects.toMatchObject(
      {
        name: 'AccessDenied',
        message:
          "The api function's role is not authorized to perform: s3:DeleteObject on media/trees/",
      },
    )
    await expect(
      s3AsRole(client, 'history').send(new GetObjectCommand(kept)),
    ).rejects.toMatchObject({ name: 'AccessDenied' })
    expect(send).not.toHaveBeenCalled()

    const deletion = new DeleteObjectCommand(kept)
    await s3AsRole(client, 'history').send(deletion)
    expect(send).toHaveBeenCalledExactlyOnceWith(deletion)
  })

  it("hides whether a file is there, as S3 does from a role that can't list files", async () => {
    const missing = Object.assign(new Error('The key does not exist.'), { name: 'NoSuchKey' })
    const client = { send: () => Promise.reject(missing) } as unknown as S3Client
    const upload = new GetObjectCommand({ Bucket: MEDIA, Key: 'uploads/a/b/original' })
    await expect(s3AsRole(client, 'api').send(upload)).rejects.toMatchObject({
      name: 'AccessDenied',
    })
  })

  it('allows an action only under the prefix it was given for', async () => {
    const client = { send: () => Promise.resolve({}) } as unknown as S3Client
    const upload = new DeleteObjectCommand({ Bucket: MEDIA, Key: 'uploads/a/b/original' })
    await expect(s3AsRole(client, 'api').send(upload)).resolves.toEqual({})
    await expect(s3AsRole(client, 'history').send(upload)).rejects.toThrow('s3:DeleteObject')
  })
})
