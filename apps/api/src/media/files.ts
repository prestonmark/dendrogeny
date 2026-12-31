import type { TransactWriteCommandInput } from '@aws-sdk/lib-dynamodb'
import type { FileChange } from '../records/repository.ts'

/*
 * Checked files, in the main table (ADR 0015):
 *
 *   File    PK TREE#<treeId>  SK FILE#<fileId>  fileId, format, size, total, and ttl unless in use
 *
 * `size` is the original's, and `total` counts its smaller versions too. An item with no format
 * or size yet is a file whose check is storing it, or stopped while it was (dynamodb.ts).
 *
 * An item says the tree has the file, and that it was checked: it's what the API trusts, not
 * what a browser says. `ttl`, in epoch seconds, is when an unused file goes. DynamoDB can take
 * days to delete an item past it, so one is treated as gone from that moment.
 */

export const FILE_PREFIX = 'FILE#'

/** How long a checked file is kept for a change to use it. */
export const UNUSED_FILE_SECONDS = 24 * 60 * 60

/** How long the file of a deleted photo or document is kept, so it can be put back. */
const DELETED_FILE_SECONDS = 30 * 24 * 60 * 60

type TransactItem = NonNullable<TransactWriteCommandInput['TransactItems']>[number]

/** The part of a transaction that starts or stops using a file. */
export function fileTransactItem(
  tableName: string,
  treePartition: string,
  file: FileChange,
  at: Date,
): TransactItem {
  const key = { PK: treePartition, SK: `${FILE_PREFIX}${file.fileId}` }
  const now = Math.floor(at.getTime() / 1000)
  if (file.action === 'release') {
    // No condition: if the item were ever missing, its record could still be deleted, and the
    // item made here only expires.
    return {
      Update: {
        TableName: tableName,
        Key: key,
        UpdateExpression: 'SET #ttl = :ttl',
        ExpressionAttributeNames: { '#ttl': 'ttl' },
        ExpressionAttributeValues: { ':ttl': now + DELETED_FILE_SECONDS },
      },
    }
  }
  return {
    Update: {
      TableName: tableName,
      Key: key,
      UpdateExpression: 'REMOVE #ttl',
      // A file in use has no ttl, so this also keeps each file to one record.
      ConditionExpression: '#ttl > :now AND #format = :format AND #size = :size',
      ExpressionAttributeNames: { '#ttl': 'ttl', '#format': 'format', '#size': 'size' },
      ExpressionAttributeValues: { ':now': now, ':format': file.format, ':size': file.size },
    },
  }
}
