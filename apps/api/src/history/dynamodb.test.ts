import { randomBytes, randomUUID } from 'node:crypto'
import { TransactionCanceledException } from '@aws-sdk/client-dynamodb'
import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb'
import { describe, expect, it, vi } from 'vitest'
import { createDynamoHistoryRepository, type HistoryDocumentClient } from './dynamodb.ts'
import { HistoryBusyError, type CopyToSave } from './save.ts'

// Saving many copies under one entry (#227): the transactions sent, and what happens when
// DynamoDB refuses one, which DynamoDB Local can't be made to do. Made-up records only.

const TREE = '11111111-1111-4111-8111-111111111111'
const ENTRY = '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b'

const copy = (data = '{}'): CopyToSave => ({
  key: { type: 'person', id: randomUUID() },
  copies: { before: { version: 1, data }, after: { version: 2, data } },
  sequence: '1',
})
const copies = (count: number) => Array.from({ length: count }, () => copy())

type Items = NonNullable<TransactWriteCommand['input']['TransactItems']>

/** A client that answers each transaction in turn with an error, or else accepts it. */
function setUp(...answers: ((items: Items) => Error | undefined)[]) {
  const sent: Items[] = []
  const send = vi.fn((command: unknown) => {
    if (!(command instanceof TransactWriteCommand)) return Promise.resolve({})
    const items = command.input.TransactItems ?? []
    sent.push(items)
    const error = answers.shift()?.(items)
    return error ? Promise.reject(error) : Promise.resolve({})
  })
  const wait = vi.fn(() => Promise.resolve())
  const history = createDynamoHistoryRepository({
    client: { send } as unknown as HistoryDocumentClient,
    tableName: 'made-up',
    wait,
  })
  return { history, sent, wait }
}

/** The transaction refused with a reason for its entry, or whichever item is given. */
const refused =
  (code: string, at = 0) =>
  (items: Items) =>
    new TransactionCanceledException({
      message: 'Transaction cancelled',
      $metadata: {},
      CancellationReasons: items.map((_, index) => ({ Code: index === at ? code : 'None' })),
    })

const checksOf = (items: Items, start: string) =>
  items.filter(({ ConditionCheck }) => String(ConditionCheck?.Key?.SK).startsWith(start))
const putsOf = (items: Items) => items.flatMap(({ Put }) => (Put ? [String(Put.Item?.SK)] : []))

describe('saveTogether', () => {
  it('checks the entry once for many copies, and each record for a removal', async () => {
    const { history, sent } = setUp()
    const outcomes = await history.saveTogether(TREE, ENTRY, copies(40))
    expect(outcomes).toEqual(Array.from({ length: 40 }, () => 'saved'))
    expect(sent).toHaveLength(1)
    const [items = []] = sent
    expect(checksOf(items, 'ENTRY#')).toHaveLength(1)
    expect(checksOf(items, 'REMOVED#')).toHaveLength(40)
    expect(new Set(putsOf(items)).size).toBe(40)
  })

  it('keeps within the 100 items a transaction takes', async () => {
    const { history, sent } = setUp()
    expect(await history.saveTogether(TREE, ENTRY, copies(100))).toHaveLength(100)
    expect(sent.length).toBeLessThanOrEqual(3)
    for (const items of sent) {
      expect(items.length).toBeLessThanOrEqual(100)
      expect(checksOf(items, 'ENTRY#')).toHaveLength(1)
    }
    expect(new Set(sent.flatMap(putsOf)).size).toBe(100)
  })

  it('keeps within the 4 MB a transaction takes', async () => {
    const { history, sent } = setUp()
    // Random, so it compresses to little less than its size.
    const big = Array.from({ length: 30 }, () => copy(randomBytes(120_000).toString('base64')))
    await history.saveTogether(TREE, ENTRY, big)
    expect(sent.length).toBeGreaterThan(1)
    for (const items of sent) {
      const bytes = items.reduce(
        (total, { Put }) => total + ((Put?.Item?.copy as Uint8Array | undefined)?.byteLength ?? 0),
        0,
      )
      expect(bytes).toBeLessThan(4_000_000)
    }
    const saved = new Set(sent.flatMap(putsOf).map((key) => key.replace(/#(before|after)$/, '')))
    expect(saved.size).toBe(30)
  })

  it.each(['TransactionConflict', 'ThrottlingError', 'ProvisionedThroughputExceeded'])(
    'waits and tries again after %s, longer each time',
    async (code) => {
      const { history, sent, wait } = setUp(refused(code), refused(code, 3))
      expect(await history.saveTogether(TREE, ENTRY, copies(3))).toEqual([
        'saved',
        'saved',
        'saved',
      ])
      expect(sent).toHaveLength(3)
      expect(wait.mock.calls).toEqual([[1], [2]])
    },
  )

  it('gives up in the end, as busy', async () => {
    const { history, sent } = setUp(
      ...Array.from({ length: 50 }, () => refused('TransactionConflict')),
    )
    await expect(history.saveTogether(TREE, ENTRY, copies(3))).rejects.toBeInstanceOf(
      HistoryBusyError,
    )
    expect(sent.length).toBeGreaterThanOrEqual(5)
    expect(sent.length).toBeLessThanOrEqual(10)
  })

  it("doesn't try again after any other error", async () => {
    const { history, sent, wait } = setUp(() => new TypeError('Not an item'))
    await expect(history.saveTogether(TREE, ENTRY, copies(3))).rejects.toBeInstanceOf(TypeError)
    expect(sent).toHaveLength(1)
    expect(wait).not.toHaveBeenCalled()
  })

  it('sends nothing for no copies', async () => {
    const { history, sent } = setUp()
    expect(await history.saveTogether(TREE, ENTRY, [])).toEqual([])
    expect(sent).toEqual([])
  })
})

describe('saveCopy', () => {
  it('waits and tries again too, as a deletion may meet another copy of its entry', async () => {
    const { history, sent } = setUp(refused('TransactionConflict'))
    const { key, copies: both, sequence } = copy()
    expect(await history.saveCopy(TREE, ENTRY, key, both, sequence)).toBe('saved')
    expect(sent).toHaveLength(2)
  })
})
