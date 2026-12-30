import {
  DeleteCommand,
  type DeleteCommandOutput,
  type UpdateCommandOutput,
} from '@aws-sdk/lib-dynamodb'
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb'

/**
 * Each account's own item (ADR 0012), outside every index:
 *
 *   PK USER#<userId>  SK ACCOUNT   displayName (#171); signInOff, turnedOffAt, turnedOffBy (#124)
 *
 * The name and the sign-in mark each change only their own attributes, and the item is
 * deleted once it holds neither, so it exists only while it holds something.
 */
export const accountKey = (userId: string) => ({ PK: `USER#${userId}`, SK: 'ACCOUNT' })

/** The subset of DynamoDBDocumentClient deleteIfEmpty uses. */
export interface AccountItemDeleter {
  send(command: DeleteCommand): Promise<DeleteCommandOutput>
}

/**
 * Deletes the account's item after an update removed something from it, if nothing is left:
 * only its keys, or no item at all, since removing from a missing item creates an empty one.
 * The condition keeps whatever was written in the meantime.
 */
export async function deleteIfEmpty(
  client: AccountItemDeleter,
  tableName: string,
  userId: string,
  updated: UpdateCommandOutput,
): Promise<void> {
  const left = Object.keys(updated.Attributes ?? {}).filter(
    (name) => name !== 'PK' && name !== 'SK',
  )
  if (left.length > 0) return
  try {
    await client.send(
      new DeleteCommand({
        TableName: tableName,
        Key: accountKey(userId),
        ConditionExpression:
          'attribute_not_exists(displayName) AND attribute_not_exists(signInOff)',
      }),
    )
  } catch (error) {
    if (!(error instanceof ConditionalCheckFailedException)) throw error
  }
}
