import { readFileSync } from 'node:fs'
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

/** The actions on the main table a function's role allows, read from its Terraform module. */
export function allowedActions(role: TableRole): Set<string> {
  const file = new URL(`../../../../infra/modules/${role}/main.tf`, import.meta.url)
  const [, policy = ''] = readFileSync(file, 'utf8').split(
    'data "aws_iam_policy_document" "table" {',
  )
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
