import { ScanCommand, UpdateCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb'
import type { AccountDirectory } from '../accounts/directory.ts'
import type { BackfillOptions } from './args.ts'

/** A problem the person running the script can fix. */
export class BackfillError extends Error {
  override name = 'BackfillError'
}

export interface BackfillDependencies {
  client: DynamoDBDocumentClient
  tableName: string
  accounts: Pick<AccountDirectory, 'emailOf'>
  /** Asks a question and returns the typed answer. */
  confirm: (question: string) => Promise<string>
  /** Shows a line of output: counts only. */
  print: (line: string) => void
}

type Item = Record<string, unknown>

const plural = (count: number, one: string, many: string) =>
  `${String(count)} ${count === 1 ? one : many}`

const isConditionFailure = (error: unknown) =>
  error instanceof Error && error.name === 'ConditionalCheckFailedException'

/**
 * Fills in, for data from before ADR 0012 (#117), each member's email from their account and
 * each tree's place in the index of all trees. It never overwrites an email already kept, so
 * running it again changes nothing. It reads only member and tree items, and prints counts.
 */
export async function runBackfill({ env }: BackfillOptions, deps: BackfillDependencies) {
  const { client, tableName, accounts, print } = deps
  if (env === 'prod') {
    const answer = await deps.confirm(
      'This changes prod. Type "prod" to fill in member emails and the tree index: ',
    )
    if (answer.trim() !== 'prod') throw new BackfillError('Cancelled: nothing was changed.')
  }

  const counts = { added: 0, kept: 0, noAccount: 0, indexed: 0, alreadyIndexed: 0 }

  /** Sets attributes the item doesn't have yet; false when it had them already. */
  async function setOnce(key: Item, attribute: string, values: Item): Promise<boolean> {
    const names = Object.keys(values)
    try {
      await client.send(
        new UpdateCommand({
          TableName: tableName,
          Key: key,
          UpdateExpression: `SET ${names.map((name) => `${name} = :${name}`).join(', ')}`,
          ConditionExpression: `attribute_exists(PK) AND attribute_not_exists(${attribute})`,
          ExpressionAttributeValues: Object.fromEntries(
            names.map((name) => [`:${name}`, values[name]]),
          ),
        }),
      )
      return true
    } catch (error) {
      if (isConditionFailure(error)) return false
      throw error
    }
  }

  async function fillMember(item: Item) {
    const key = { PK: item.PK, SK: item.SK }
    if (typeof item.email === 'string') {
      counts.kept += 1
      return
    }
    const userId = typeof item.userId === 'string' ? item.userId : ''
    const email = await accounts.emailOf(userId).catch(() => undefined)
    if (email === undefined) counts.noAccount += 1
    else if (await setOnce(key, 'email', { email })) counts.added += 1
    else counts.kept += 1
  }

  async function indexTree(item: Item) {
    const key = { PK: item.PK, SK: item.SK }
    if (typeof item.GSI1PK === 'string') {
      counts.alreadyIndexed += 1
      return
    }
    const treeId = typeof item.treeId === 'string' ? item.treeId : ''
    const added = await setOnce(key, 'GSI1PK', { GSI1PK: 'TREES', GSI1SK: `TREE#${treeId}` })
    counts[added ? 'indexed' : 'alreadyIndexed'] += 1
  }

  let startKey: Item | undefined
  do {
    const page = await client.send(
      new ScanCommand({
        TableName: tableName,
        FilterExpression: 'begins_with(SK, :member) OR SK = :meta',
        ProjectionExpression: 'PK, SK, userId, treeId, email, GSI1PK',
        ExpressionAttributeValues: { ':member': 'MEMBER#', ':meta': 'META' },
        ...(startKey && { ExclusiveStartKey: startKey }),
      }),
    )
    for (const item of page.Items ?? []) {
      if (item.SK === 'META') await indexTree(item)
      else await fillMember(item)
    }
    startKey = page.LastEvaluatedKey
  } while (startKey)

  print(
    `Members: ${plural(counts.added, 'email', 'emails')} added, ${String(counts.kept)} already had one, ${String(counts.noAccount)} with no account`,
  )
  print(
    `Trees: ${plural(counts.indexed, 'tree', 'trees')} added to the index, ${String(counts.alreadyIndexed)} already in it`,
  )
}
