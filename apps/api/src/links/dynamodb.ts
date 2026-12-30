import {
  TransactWriteCommand,
  type TransactWriteCommandInput,
  type TransactWriteCommandOutput,
} from '@aws-sdk/lib-dynamodb'
import { runningKindOf } from '../clear/dynamodb.ts'
import { entryPut } from '../history/dynamodb.ts'
import { summaryEntry } from '../history/summary.ts'
import { TreeBusyError, TreeNotFoundError } from '../records/repository.ts'
import type { LinkOutcome, PersonLinkRepository } from './repository.ts'

/** The subset of DynamoDBDocumentClient this repository uses, so tests can fake it. */
export interface LinkDocumentClient {
  send(command: TransactWriteCommand): Promise<TransactWriteCommandOutput>
}

export interface DynamoLinkOptions {
  client: LinkDocumentClient
  tableName: string
  /** The current time, to tell a running job's mark from a lapsed one; tests may fix it. */
  now?: () => Date
}

type TransactItem = NonNullable<TransactWriteCommandInput['TransactItems']>[number]
interface CancellationReason {
  Code?: string
  Item?: Record<string, unknown>
}

/** A transaction's cancellation reasons, one per item, or undefined for any other error. */
function cancellationReasons(error: unknown): CancellationReason[] | undefined {
  if (!(error instanceof Error) || error.name !== 'TransactionCanceledException') return undefined
  return (error as { CancellationReasons?: CancellationReason[] }).CancellationReasons ?? []
}

const failed = (reason: CancellationReason | undefined) => reason?.Code === 'ConditionalCheckFailed'

export function createDynamoLinkRepository({
  client,
  tableName,
  now = () => new Date(),
}: DynamoLinkOptions): PersonLinkRepository {
  const treeKey = (treeId: string) => ({ PK: `TREE#${treeId}`, SK: 'META' })

  /** Checks the tree exists and no background job holds it; first in every transaction. */
  function treeFree(treeId: string, update?: { expression: string; values: object }) {
    const condition =
      'attribute_exists(PK) AND (attribute_not_exists(runningUntil) OR runningUntil <= :nowMs)'
    const values = { ':nowMs': now().getTime(), ...update?.values }
    const item: TransactItem = update
      ? {
          Update: {
            TableName: tableName,
            Key: treeKey(treeId),
            UpdateExpression: update.expression,
            ConditionExpression: condition,
            ExpressionAttributeValues: values,
            ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
          },
        }
      : {
          ConditionCheck: {
            TableName: tableName,
            Key: treeKey(treeId),
            ConditionExpression: condition,
            ExpressionAttributeValues: values,
            ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
          },
        }
    return item
  }

  function personExists(treeId: string, personId: string): TransactItem {
    return {
      ConditionCheck: {
        TableName: tableName,
        Key: { PK: `TREE#${treeId}`, SK: `PERSON#${personId}` },
        ConditionExpression: 'attribute_exists(PK)',
      },
    }
  }

  /**
   * Runs the transaction: the tree's item first, then the person's, then the member's or the
   * history entry. A busy or missing tree comes before a missing person, since a clear may be
   * deleting people.
   */
  async function run(
    treeId: string,
    items: TransactItem[],
    { hasPerson, hasMember }: { hasPerson: boolean; hasMember: boolean },
  ): Promise<LinkOutcome> {
    try {
      await client.send(new TransactWriteCommand({ TransactItems: items }))
      return 'set'
    } catch (error) {
      const reasons = cancellationReasons(error)
      if (!reasons) throw error
      const [tree, ...rest] = reasons
      if (failed(tree)) {
        if (!tree?.Item) throw new TreeNotFoundError(`Tree ${treeId} doesn't exist`)
        throw new TreeBusyError(runningKindOf(tree.Item) === 'clear' ? 'clear' : 'import')
      }
      if (hasPerson && failed(rest[0])) return 'person_missing'
      if (hasMember && failed(rest.at(-1))) return 'not_member'
      throw error
    }
  }

  return {
    setHomePerson(treeId, personId, by) {
      const tree =
        personId === null
          ? treeFree(treeId, { expression: 'REMOVE homePersonId', values: {} })
          : treeFree(treeId, {
              expression: 'SET homePersonId = :person',
              values: { ':person': personId },
            })
      const entry = summaryEntry(
        by,
        { kind: 'home_person', ...(personId !== null && { personId }) },
        now(),
      )
      const items = [
        tree,
        ...(personId === null ? [] : [personExists(treeId, personId)]),
        entryPut(tableName, treeId, entry),
      ]
      return run(treeId, items, { hasPerson: personId !== null, hasMember: false })
    },

    setOwnPerson(treeId, userId, personId) {
      const member: TransactItem = {
        Update: {
          TableName: tableName,
          Key: { PK: `TREE#${treeId}`, SK: `MEMBER#${userId}` },
          ConditionExpression: 'attribute_exists(PK)',
          ...(personId === null
            ? { UpdateExpression: 'REMOVE personId' }
            : {
                UpdateExpression: 'SET personId = :person',
                ExpressionAttributeValues: { ':person': personId },
              }),
        },
      }
      const items =
        personId === null
          ? [treeFree(treeId), member]
          : [treeFree(treeId), personExists(treeId, personId), member]
      return run(treeId, items, { hasPerson: personId !== null, hasMember: true })
    },
  }
}
