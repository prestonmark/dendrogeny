import {
  DeleteCommand,
  GetCommand,
  PutCommand,
  type DeleteCommandOutput,
  type GetCommandOutput,
  type PutCommandOutput,
} from '@aws-sdk/lib-dynamodb'
import type { SignInRepository } from './repository.ts'

/**
 * Sign-in turned off, one item per account (ADR 0012, #124), outside every index:
 *
 *   PK USER#<userId>  SK ACCOUNT   signInOff: true, turnedOffAt, turnedOffBy (the admin's ID)
 *
 * The item exists only while sign-in is off.
 */

/** The subset of DynamoDBDocumentClient this repository uses, so tests can fake it. */
export interface SignInDocumentClient {
  send(command: GetCommand): Promise<GetCommandOutput>
  send(command: PutCommand): Promise<PutCommandOutput>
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
  const key = (userId: string) => ({ PK: `USER#${userId}`, SK: 'ACCOUNT' })

  return {
    async isSignInOff(userId) {
      const result = await client.send(
        // Consistent, so turning sign-in off takes effect on the very next request.
        new GetCommand({ TableName: tableName, Key: key(userId), ConsistentRead: true }),
      )
      return result.Item?.signInOff === true
    },

    async turnOff(userId, by, at) {
      await client.send(
        new PutCommand({
          TableName: tableName,
          Item: { ...key(userId), signInOff: true, turnedOffAt: at.toISOString(), turnedOffBy: by },
        }),
      )
    },

    async turnOn(userId) {
      await client.send(new DeleteCommand({ TableName: tableName, Key: key(userId) }))
    },
  }
}
