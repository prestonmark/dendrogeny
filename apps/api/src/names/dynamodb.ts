import {
  DeleteCommand,
  GetCommand,
  UpdateCommand,
  type DeleteCommandOutput,
  type GetCommandOutput,
  type UpdateCommandOutput,
} from '@aws-sdk/lib-dynamodb'
import { accountKey, deleteIfEmpty } from '../accounts/item.ts'
import type { NameRepository } from './repository.ts'

/** Display names, as `displayName` on each account's own item (see accounts/item.ts). */

/** The subset of DynamoDBDocumentClient this repository uses, so tests can fake it. */
export interface NameDocumentClient {
  send(command: GetCommand): Promise<GetCommandOutput>
  send(command: UpdateCommand): Promise<UpdateCommandOutput>
  send(command: DeleteCommand): Promise<DeleteCommandOutput>
}

export interface DynamoNameOptions {
  client: NameDocumentClient
  tableName: string
}

export function createDynamoNameRepository({
  client,
  tableName,
}: DynamoNameOptions): NameRepository {
  return {
    async getName(userId) {
      const result = await client.send(
        new GetCommand({
          TableName: tableName,
          Key: accountKey(userId),
          ProjectionExpression: 'displayName',
          // Consistent, so the page shows a name the moment it's saved.
          ConsistentRead: true,
        }),
      )
      const name: unknown = result.Item?.displayName
      return typeof name === 'string' ? name : undefined
    },

    async setName(userId, name) {
      if (name !== null) {
        await client.send(
          new UpdateCommand({
            TableName: tableName,
            Key: accountKey(userId),
            UpdateExpression: 'SET displayName = :name',
            ExpressionAttributeValues: { ':name': name },
          }),
        )
        return
      }
      const updated = await client.send(
        new UpdateCommand({
          TableName: tableName,
          Key: accountKey(userId),
          UpdateExpression: 'REMOVE displayName',
          ReturnValues: 'ALL_NEW',
        }),
      )
      await deleteIfEmpty(client, tableName, userId, updated)
    },
  }
}
