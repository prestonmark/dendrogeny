import { readFileSync } from 'node:fs'
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3'
import {
  BatchGetCommand,
  BatchWriteCommand,
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
  TransactGetCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb'
import type { LocalTable } from '../local/app.ts'

// DynamoDB Local doesn't check permissions, so a function can pass every test and still be
// refused in AWS (#230). Tests give each function a client that refuses what its role does.

/** The Lambda functions that use the main table, by their module in infra/modules. */
export const TABLE_ROLES = ['api', 'clear', 'history', 'import'] as const
export type TableRole = (typeof TABLE_ROLES)[number]

const ONE_ACTION = [
  [BatchGetCommand, 'BatchGetItem'],
  [BatchWriteCommand, 'BatchWriteItem'],
  [DeleteCommand, 'DeleteItem'],
  [GetCommand, 'GetItem'],
  [PutCommand, 'PutItem'],
  [QueryCommand, 'Query'],
  [ScanCommand, 'Scan'],
  [TransactGetCommand, 'GetItem'],
  [UpdateCommand, 'UpdateItem'],
] as const

const IN_TRANSACTION = {
  ConditionCheck: 'ConditionCheckItem',
  Delete: 'DeleteItem',
  Put: 'PutItem',
  Update: 'UpdateItem',
} as const

/** The IAM actions a command needs. A transaction needs those of the items in it. */
export function actionsOf(command: object): string[] {
  if (command instanceof TransactWriteCommand) {
    const kinds = (command.input.TransactItems ?? []).flatMap((item) => Object.keys(item))
    return [...new Set(kinds)].map(
      (kind) => `dynamodb:${IN_TRANSACTION[kind as keyof typeof IN_TRANSACTION]}`,
    )
  }
  const known = ONE_ACTION.find(([type]) => command instanceof type)
  // A new kind of command needs adding here, rather than passing unchecked.
  if (!known) throw new Error(`Unknown DynamoDB command: ${command.constructor.name}`)
  return [`dynamodb:${known[1]}`]
}

/** A function's Terraform module, which holds its role's policies. */
function moduleText(role: TableRole): string {
  const file = new URL(`../../../../infra/modules/${role}/main.tf`, import.meta.url)
  return readFileSync(file, 'utf8')
}

/** The actions on the main table a function's role allows, read from its Terraform module. */
export function allowedActions(role: TableRole): Set<string> {
  const [, policy = ''] = moduleText(role).split('data "aws_iam_policy_document" "table" {')
  // Up to the block's own closing brace, the first at the start of a line.
  const [block = ''] = policy.split('\n}')
  const actions = [...block.matchAll(/"(dynamodb:\w+)"/g)].map(([, action = '']) => action)
  if (actions.length === 0) throw new Error(`No table policy found for the ${role} function`)
  return new Set(actions)
}

/** The same table, reached as one function's role: what it doesn't allow is refused, as in AWS. */
export function asRole({ client, tableName }: LocalTable, role: TableRole): LocalTable {
  const allowed = allowedActions(role)
  const send = (command: Parameters<typeof client.send>[0], ...rest: []) => {
    const refused = actionsOf(command).find((action) => !allowed.has(action))
    if (refused !== undefined) {
      const error = new Error(
        `The ${role} function's role is not authorized to perform: ${refused}`,
      )
      error.name = 'AccessDeniedException'
      return Promise.reject(error)
    }
    // Through the client itself, so tests can still spy on it.
    return client.send(command, ...rest)
  }
  return {
    tableName,
    client: new Proxy(client, {
      get: (target, key, receiver): unknown =>
        key === 'send' ? send : Reflect.get(target, key, receiver),
    }),
  }
}

// --- The buckets (ADR 0015, #234) ---

/** The buckets functions use, by the end of their names: `<project>-<env>-<bucket>-<account>`. */
const BUCKETS = ['transfers', 'media'] as const
type BucketKind = (typeof BUCKETS)[number]

/** What a role may do with the files under one prefix of a bucket. */
export interface BucketGrant {
  bucket: BucketKind
  prefix: string
  actions: string[]
}

/** What a role's policies allow in the buckets, read from its Terraform module. */
export function bucketGrants(role: TableRole): BucketGrant[] {
  const text = moduleText(role)
  return [...text.matchAll(/^ {2}statement \{\n([\s\S]*?)^ {2}\}/gm)].flatMap(
    ([, statement = '']): BucketGrant[] => {
      const actions = [...statement.matchAll(/"(s3:[^"]+)"/g)].map(([, action = '']) => action)
      if (actions.length === 0) return []
      const resources = /resources\s*=\s*\[([^\]]*)\]/.exec(statement)?.[1] ?? ''
      const grants = [...resources.matchAll(/"([^"]+)"/g)].map(([, resource = '']) => {
        const match = /^\$\{var\.(\w+)_bucket_arn\}\/(.+\/)\*$/.exec(resource)
        const bucket = BUCKETS.find((kind) => kind === match?.[1])
        // Anything this can't read would otherwise pass as a permission the role lacks, or has.
        if (!match?.[2] || !bucket || /effect|condition/.test(statement)) {
          throw new Error(`Can't read an S3 statement in the ${role} function's policies`)
        }
        return { bucket, prefix: match[2], actions }
      })
      if (grants.length === 0) throw new Error(`No resources in the ${role} function's S3 policy`)
      return grants
    },
  )
}

interface BucketAction {
  action: string
  bucket: BucketKind
  key: string
}

function bucketKind(name: string | undefined): BucketKind {
  const kind = /-(\w+?)(?:-\d{12})?$/.exec(name ?? '')?.[1]
  const known = BUCKETS.find((bucket) => bucket === kind)
  if (!known) throw new Error(`Unknown bucket: ${String(name)}`)
  return known
}

const ONE_FILE = [
  [DeleteObjectCommand, 's3:DeleteObject'],
  [GetObjectCommand, 's3:GetObject'],
  [HeadObjectCommand, 's3:GetObject'],
  [PutObjectCommand, 's3:PutObject'],
] as const

/** The IAM actions an S3 command needs, and on which files. */
export function bucketActionsOf(command: object): BucketAction[] {
  if (command instanceof CopyObjectCommand) {
    const { Bucket, Key = '', CopySource = '' } = command.input
    const [source = '', ...key] = CopySource.replace(/^\//, '').split('/')
    return [
      {
        action: 's3:GetObject',
        bucket: bucketKind(source),
        key: key.map(decodeURIComponent).join('/'),
      },
      { action: 's3:PutObject', bucket: bucketKind(Bucket), key: Key },
    ]
  }
  if (command instanceof DeleteObjectsCommand) {
    const bucket = bucketKind(command.input.Bucket)
    return (command.input.Delete?.Objects ?? []).map(({ Key = '' }) => ({
      action: 's3:DeleteObject',
      bucket,
      key: Key,
    }))
  }
  for (const [type, action] of ONE_FILE) {
    if (command instanceof type) {
      const { Bucket, Key = '' } = command.input
      return [{ action, bucket: bucketKind(Bucket), key: Key }]
    }
  }
  // A new kind of command needs adding here, rather than passing unchecked.
  throw new Error(`Unknown S3 command: ${command.constructor.name}`)
}

/** The same client, reached as one function's role: what it doesn't allow is refused, as in AWS. */
export function s3AsRole(client: S3Client, role: TableRole): S3Client {
  const grants = bucketGrants(role)
  const send = async (command: Parameters<typeof client.send>[0], ...rest: []) => {
    const refused = bucketActionsOf(command).find(
      ({ action, bucket, key }) =>
        !grants.some(
          (grant) =>
            grant.bucket === bucket &&
            key.startsWith(grant.prefix) &&
            grant.actions.includes(action),
        ),
    )
    if (refused) {
      const [prefix = ''] = refused.key.split('/')
      const error = new Error(
        `The ${role} function's role is not authorized to perform: ${refused.action} on ${refused.bucket}/${prefix}/`,
      )
      error.name = 'AccessDenied'
      throw error
    }
    try {
      return await client.send(command, ...rest)
    } catch (error) {
      if (!(error instanceof Error) || error.name !== 'NoSuchKey') throw error
      // No function may list a bucket's files, and to one that can't, S3 doesn't say whether a
      // file is there.
      const hidden = new Error('Access Denied')
      hidden.name = 'AccessDenied'
      throw hidden
    }
  }
  return new Proxy(client, {
    get: (target, key, receiver): unknown =>
      key === 'send' ? send : Reflect.get(target, key, receiver),
  })
}
