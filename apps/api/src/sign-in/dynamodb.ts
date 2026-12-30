import {
  DeleteCommand,
  GetCommand,
  UpdateCommand,
  type DeleteCommandOutput,
  type GetCommandOutput,
  type UpdateCommandOutput,
} from '@aws-sdk/lib-dynamodb'
import { accountKey, deleteIfEmpty } from '../accounts/item.ts'
import type { SignInRepository } from './repository.ts'

/**
 * Sign-in turned off (ADR 0012, #124), as `signInOff: true`, `turnedOffAt` and `turnedOffBy`
 * (the admin's ID) on each account's own item, which also holds their display name (#171).
 * See accounts/item.ts.
 */

/** The subset of DynamoDBDocumentClient this repository uses, so tests can fake it. */
export interface SignInDocumentClient {
  send(command: GetCommand): Promise<GetCommandOutput>
  send(command: UpdateCommand): Promise<UpdateCommandOutput>
  send(command: DeleteCommand): Promise<DeleteCommandOutput>
}

export interface DynamoSignInOptions {
  client: SignInDocumentClient
  tableName: string
}

export function createDynamoSignInRepository({
  client,
  tableName,
}: DynamoSignInOptions): SignInRepository {
  const key = accountKey

  return {
    async isSignInOff(userId) {
      const result = await client.send(
        // Consistent, so turning sign-in off takes effect on the very next request.
        new GetCommand({ TableName: tableName, Key: key(userId), ConsistentRead: true }),
      )
      return result.Item?.signInOff === true
    },

    async turnOff(userId, by, at) {
      // An update, so the account's name stays.
      await client.send(
        new UpdateCommand({
          TableName: tableName,
          Key: key(userId),
          UpdateExpression: 'SET signInOff = :off, turnedOffAt = :at, turnedOffBy = :by',
          ExpressionAttributeValues: { ':off': true, ':at': at.toISOString(), ':by': by },
        }),
      )
    },

    async turnOn(userId) {
      const updated = await client.send(
        new UpdateCommand({
          TableName: tableName,
          Key: key(userId),
          UpdateExpression: 'REMOVE signInOff, turnedOffAt, turnedOffBy',
          ReturnValues: 'ALL_NEW',
        }),
      )
      await deleteIfEmpty(client, tableName, userId, updated)
    },
  }
}
