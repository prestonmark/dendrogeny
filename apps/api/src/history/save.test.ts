import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CopyStore } from './save.ts'
import { handleStreamEvent, HistoryBusyError, saveCopies } from './save.ts'
import type { StreamRecord } from './stream.ts'
import type { MediaStorage } from '../media/storage.ts'
import type { StoredEditEntry } from './repository.ts'

// What the history function does with a batch: the store is faked here, to fail on demand.
// The integration tests run it against DynamoDB Local's own stream. Made-up records only.

afterEach(() => {
  vi.restoreAllMocks()
})

const TREE = '11111111-1111-4111-8111-111111111111'
const ADA = '22222222-2222-4222-8222-222222222222'
const BEA = '33333333-3333-4333-8333-333333333333'
const ENTRY = '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b'
const LATER = '0190a1b2-c3d9-7e5f-8a6b-7c8d9e0f1a2b'
const AT = 1_798_000_000
const SECRET_NAME = 'Hazelgrove'

function item(id: string, version: number, changeId?: string) {
  return {
    PK: { S: `TREE#${TREE}` },
    SK: { S: `PERSON#${id}` },
    type: { S: 'person' },
    id: { S: id },
    version: { N: String(version) },
    data: { S: JSON.stringify({ id, sex: 'female', names: [{ surname: SECRET_NAME }] }) },
    ...(changeId !== undefined && { changeId: { S: changeId } }),
  }
}

function streamRecord(
  sequence: string,
  eventName: 'INSERT' | 'REMOVE',
  image: ReturnType<typeof item>,
): StreamRecord {
  return {
    eventID: sequence,
    eventName,
    dynamodb: {
      ApproximateCreationDateTime: AT,
      Keys: { PK: image.PK, SK: image.SK },
      SequenceNumber: sequence,
      ...(eventName === 'REMOVE' ? { OldImage: image } : { NewImage: image }),
    },
  }
}

function entry(entryId: string, records: StoredEditEntry['records']): StoredEditEntry {
  return {
    entryId,
    at: new Date(AT * 1000).toISOString(),
    kind: 'edit',
    userId: 'user-1',
    treeVersion: 3,
    records,
  }
}

/** A store that saves everything and finds no entries, unless told otherwise. */
function fakeStore(implementation: Partial<CopyStore> = {}) {
  const saveCopy = vi.fn<CopyStore['saveCopy']>(
    implementation.saveCopy ?? (() => Promise.resolve('saved')),
  )
  return {
    saveCopy,
    // An entry's copies together are, by default, as they'd be one by one.
    saveTogether: vi.fn<CopyStore['saveTogether']>(
      implementation.saveTogether ??
        ((treeId, entryId, copies) =>
          Promise.all(
            copies.map((each) => saveCopy(treeId, entryId, each.key, each.copies, each.sequence)),
          )),
    ),
    entriesBetween: vi.fn<CopyStore['entriesBetween']>(
      implementation.entriesBetween ?? (() => Promise.resolve([])),
    ),
  }
}

describe('saveCopies', () => {
  it("saves an edit's copy under the entry its record names", async () => {
    const store = fakeStore()
    const summary = await saveCopies(store, [streamRecord('1', 'INSERT', item(ADA, 1, ENTRY))])

    expect(store.saveCopy).toHaveBeenCalledWith(
      TREE,
      ENTRY,
      { type: 'person', id: ADA },
      { after: { version: 1, data: expect.any(String) as string } },
      '1',
    )
    expect(summary).toEqual({
      counts: { saved: 1, already: 0, skipped: 0, invalid: 0, noEntry: 0, removed: 0, failed: 0 },
    })
  })

  it("finds a deletion's entry among those made around its time", async () => {
    const store = fakeStore({
      entriesBetween: vi.fn(() =>
        Promise.resolve([
          entry(ENTRY, [{ type: 'person', id: ADA, action: 'update', version: 2 }]),
          entry(LATER, [{ type: 'person', id: ADA, action: 'delete', version: 2 }]),
        ]),
      ),
    })
    await saveCopies(store, [streamRecord('1', 'REMOVE', item(ADA, 2))])

    const [treeId, from, to] = store.entriesBetween.mock.calls[0] ?? []
    expect(treeId).toBe(TREE)
    // DynamoDB Local gives times to the minute; AWS to the second.
    expect(from).toEqual(new Date((AT - 5 * 60) * 1000))
    expect(to).toEqual(new Date((AT + 2 * 60) * 1000))
    expect(store.saveCopy.mock.calls[0]?.[1]).toBe(LATER)
  })

  it('reads the entries around a time once for all the deletions in a tree', async () => {
    const store = fakeStore()
    await saveCopies(store, [
      streamRecord('1', 'REMOVE', item(ADA, 2)),
      streamRecord('2', 'REMOVE', item(BEA, 1)),
    ])
    expect(store.entriesBetween).toHaveBeenCalledTimes(1)
  })

  it('skips a deletion no entry lists, as a clear makes', async () => {
    const store = fakeStore()
    const summary = await saveCopies(store, [streamRecord('1', 'REMOVE', item(ADA, 2))])
    expect(store.saveCopy).not.toHaveBeenCalled()
    expect(summary.counts).toMatchObject({ noEntry: 1, saved: 0 })
  })

  it("tries the next entry when another deletion's copy is already under the first", async () => {
    const deleted = [{ type: 'person' as const, id: ADA, action: 'delete' as const, version: 1 }]
    const store = fakeStore({
      entriesBetween: vi.fn(() => Promise.resolve([entry(ENTRY, deleted), entry(LATER, deleted)])),
      saveCopy: vi.fn<CopyStore['saveCopy']>((_tree, entryId) =>
        Promise.resolve(entryId === ENTRY ? 'taken' : 'saved'),
      ),
    })
    const summary = await saveCopies(store, [streamRecord('1', 'REMOVE', item(ADA, 1))])
    expect(store.saveCopy.mock.calls.map((call) => call[1])).toEqual([ENTRY, LATER])
    expect(summary.counts.saved).toBe(1)
  })

  it("saves one record's writes in stream order, so each deletion takes its own entry", async () => {
    const deleted = [{ type: 'person' as const, id: ADA, action: 'delete' as const, version: 1 }]
    const taken = new Map<string, string>()
    const store = fakeStore({
      entriesBetween: () => Promise.resolve([entry(ENTRY, deleted), entry(LATER, deleted)]),
      // Slow to save, so two deletions saved side by side would both see the first entry free.
      saveCopy: async (_tree, entryId, _key, _copies, sequence) => {
        await new Promise((resolve) => setTimeout(resolve, 5))
        if (taken.has(entryId)) return taken.get(entryId) === sequence ? 'already' : 'taken'
        taken.set(entryId, sequence)
        return 'saved'
      },
    })
    await saveCopies(store, [
      streamRecord('1', 'REMOVE', item(ADA, 1)),
      streamRecord('2', 'REMOVE', item(ADA, 1)),
    ])
    expect(Object.fromEntries(taken)).toEqual({ [ENTRY]: '1', [LATER]: '2' })
  })

  it('counts copies already saved, and those whose entry has gone with its tree', async () => {
    const answers: ('already' | 'no_entry')[] = ['already', 'no_entry']
    const store = fakeStore({
      saveCopy: vi.fn<CopyStore['saveCopy']>(() => Promise.resolve(answers.shift() ?? 'saved')),
    })
    const summary = await saveCopies(store, [
      streamRecord('1', 'INSERT', item(ADA, 1, ENTRY)),
      streamRecord('2', 'INSERT', item(BEA, 1, ENTRY)),
    ])
    expect(summary.counts).toMatchObject({ saved: 0, already: 1, noEntry: 1 })
  })

  it("counts copies refused because the record's history was removed, trying no other entry", async () => {
    const deleted = [{ type: 'person' as const, id: ADA, action: 'delete' as const, version: 1 }]
    const store = fakeStore({
      entriesBetween: () => Promise.resolve([entry(ENTRY, deleted), entry(LATER, deleted)]),
      saveCopy: () => Promise.resolve('removed'),
    })
    const summary = await saveCopies(store, [
      streamRecord('1', 'REMOVE', item(ADA, 1)),
      streamRecord('2', 'INSERT', item(BEA, 1, ENTRY)),
    ])
    expect(summary.counts).toMatchObject({ saved: 0, removed: 2, failed: 0 })
    // Under the later entry, the removed details would be back in the history.
    expect(store.saveCopy).toHaveBeenCalledTimes(2)
  })

  it('counts records skipped and records it cannot read', async () => {
    const summary = await saveCopies(fakeStore(), [
      streamRecord('1', 'INSERT', item(ADA, 1)),
      { eventName: 'INSERT' },
    ])
    expect(summary.counts).toMatchObject({ skipped: 1, invalid: 1 })
  })

  it('names the first record that failed, so the batch is retried from there', async () => {
    const store = fakeStore({
      saveCopy: vi.fn<CopyStore['saveCopy']>((_tree, _entry, key) =>
        key.id === ADA ? Promise.resolve('saved') : Promise.reject(new Error(SECRET_NAME)),
      ),
    })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const summary = await saveCopies(store, [
      streamRecord('1', 'INSERT', item(ADA, 1, ENTRY)),
      streamRecord('2', 'INSERT', item(BEA, 1, ENTRY)),
      streamRecord('3', 'INSERT', item(BEA, 2, LATER)),
    ])
    expect(summary).toEqual({
      counts: { saved: 1, already: 0, skipped: 0, invalid: 0, noEntry: 0, removed: 0, failed: 2 },
      firstFailure: '2',
    })
  })
})

// A merged import changes thousands of records under one entry (#227). DynamoDB refuses
// transactions that meet on an item, as any two copies' do on their entry.
describe('saveCopies: many records under one entry', () => {
  const ids = Array.from(
    { length: 30 },
    (_, n) => `44444444-4444-4444-8444-${String(n).padStart(12, '0')}`,
  )
  const edits = ids.map((id, n) => streamRecord(String(n + 1), 'INSERT', item(id, 2, ENTRY)))
  const silent = () => vi.spyOn(console, 'error').mockImplementation(() => undefined)

  it("saves each entry's copies together, in the order they came", async () => {
    const store = fakeStore()
    const other = streamRecord('99', 'INSERT', item(BEA, 1, LATER))
    const summary = await saveCopies(store, [...edits.slice(0, 10), other, ...edits.slice(10)])
    expect(store.saveTogether).toHaveBeenCalledTimes(2)
    const calls = store.saveTogether.mock.calls.map(([treeId, entryId, copies]) => ({
      treeId,
      entryId,
      ids: copies.map(({ key }) => key.id),
    }))
    expect(calls).toEqual([
      { treeId: TREE, entryId: ENTRY, ids },
      { treeId: TREE, entryId: LATER, ids: [BEA] },
    ])
    expect(summary.counts).toMatchObject({ saved: 31, failed: 0 })
  })

  it('counts what became of each', async () => {
    const outcomes = ['saved', 'already', 'removed', 'saved', 'no_entry'] as const
    const store = fakeStore({ saveTogether: () => Promise.resolve([...outcomes]) })
    const summary = await saveCopies(store, edits.slice(0, 5))
    expect(summary.counts).toMatchObject({ saved: 2, already: 1, removed: 1, noEntry: 1 })
    expect(summary.firstFailure).toBeUndefined()
  })

  it("saves the rest one by one when one of them can't be saved", async () => {
    silent()
    const bad = ids[12]
    const store = fakeStore({
      saveTogether: () => Promise.reject(new TypeError(SECRET_NAME)),
      saveCopy: (_tree, _entry, key) =>
        key.id === bad ? Promise.reject(new TypeError(SECRET_NAME)) : Promise.resolve('saved'),
    })
    const summary = await saveCopies(store, edits)
    expect(summary.counts).toMatchObject({ saved: 29, failed: 1 })
    expect(summary.firstFailure).toBe('13')
  })

  it("doesn't try one by one when DynamoDB is too busy, leaving the batch to be retried", async () => {
    const errors = silent()
    const store = fakeStore({ saveTogether: () => Promise.reject(new HistoryBusyError()) })
    const summary = await saveCopies(store, edits)
    expect(store.saveCopy).not.toHaveBeenCalled()
    expect(summary.counts).toMatchObject({ saved: 0, failed: 30 })
    expect(summary.firstFailure).toBe('1')
    // Once for them all, not once for each.
    expect(errors).toHaveBeenCalledTimes(1)
  })

  it('never saves two things under one tree at once, deletions included', async () => {
    const deleted = ids.map((id) => ({
      type: 'person' as const,
      id,
      action: 'delete' as const,
      version: 1,
    }))
    let running = 0
    let most = 0
    const slowly = async <T>(result: T) => {
      running += 1
      most = Math.max(most, running)
      await new Promise((resolve) => setTimeout(resolve, 1))
      running -= 1
      return result
    }
    const store = fakeStore({
      entriesBetween: () => Promise.resolve([entry(ENTRY, deleted)]),
      saveCopy: () => slowly('saved' as const),
      saveTogether: (_tree, _entry, copies) => slowly(copies.map(() => 'saved' as const)),
    })
    const summary = await saveCopies(store, [
      ...ids.map((id, n) => streamRecord(String(n + 1), 'REMOVE', item(id, 1))),
      streamRecord('98', 'INSERT', item(ADA, 2, ENTRY)),
      streamRecord('99', 'INSERT', item(BEA, 2, ENTRY)),
    ])
    expect(summary.counts).toMatchObject({ saved: 32, failed: 0 })
    expect(most).toBe(1)
  })
})

/** The function's dependencies, for a batch with no files to delete. */
const only = (copies: CopyStore) => ({
  copies,
  files: { deleteFiles: () => Promise.reject(new Error('No files to delete')) },
})

describe('handleStreamEvent', () => {
  it('reports the first failure as a batch item failure, logging error types only', async () => {
    const store = fakeStore({ saveCopy: vi.fn(() => Promise.reject(new TypeError(SECRET_NAME))) })
    const logged: string[] = []
    for (const method of ['info', 'warn', 'error'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(' '))
      })
    }

    const response = await handleStreamEvent(only(store), {
      Records: [streamRecord('7', 'INSERT', item(ADA, 1, ENTRY))],
    })

    expect(response).toEqual({ batchItemFailures: [{ itemIdentifier: '7' }] })
    expect(logged.join('\n')).toContain('TypeError')
    expect(logged.join('\n')).not.toContain(SECRET_NAME)
    expect(logged.join('\n')).not.toContain('Ada')
  })

  it('logs the counts and IDs, never names or record contents', async () => {
    const logged: string[] = []
    vi.spyOn(console, 'info').mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(' '))
    })
    const response = await handleStreamEvent(only(fakeStore()), {
      Records: [streamRecord('1', 'INSERT', item(ADA, 1, ENTRY))],
    })
    expect(response).toEqual({ batchItemFailures: [] })
    expect(JSON.parse(logged.join(''))).toMatchObject({
      level: 'info',
      event: 'history_copies',
      saved: 1,
    })
    expect(logged.join('\n')).not.toContain(SECRET_NAME)
  })

  it("drops an event that isn't a batch of stream records, logging that it did", async () => {
    const errors: string[] = []
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(' '))
    })
    expect(await handleStreamEvent(only(fakeStore()), { nothing: true })).toEqual({
      batchItemFailures: [],
    })
    expect(errors.join('')).toContain('history_event_invalid')
  })
})

// A file's item going is what deletes the file (ADR 0015, #236), whatever made it go.
describe('handleStreamEvent: files', () => {
  const MILL = '44444444-4444-7444-8444-444444444444'
  const BRIDGE = '55555555-5555-7555-8555-555555555555'
  const file = (
    sequence: string,
    fileId: string,
    eventName: StreamRecord['eventName'] = 'REMOVE',
  ) => {
    const Keys = { PK: { S: `TREE#${TREE}` }, SK: { S: `FILE#${fileId}` } }
    return {
      eventID: sequence,
      eventName,
      dynamodb: { ApproximateCreationDateTime: AT, Keys, SequenceNumber: sequence },
    }
  }
  type DeleteFiles = MediaStorage['deleteFiles']
  const storage = (implementation: DeleteFiles = () => Promise.resolve([])) => ({
    deleteFiles: vi.fn<DeleteFiles>(implementation),
  })
  const failsToSave = () =>
    fakeStore({ saveCopy: () => Promise.reject(new TypeError(SECRET_NAME)) })
  function quietly() {
    const logged: string[] = []
    for (const method of ['info', 'error'] as const) {
      vi.spyOn(console, method).mockImplementation((line: unknown) => {
        logged.push(String(line))
      })
    }
    return logged
  }

  it('deletes the files whose items have gone, together, and saves copies as before', async () => {
    const logged = quietly()
    const [copies, files] = [fakeStore(), storage()]
    const response = await handleStreamEvent(
      { copies, files },
      {
        Records: [
          file('1', MILL),
          streamRecord('2', 'INSERT', item(ADA, 1, ENTRY)),
          file('3', BRIDGE),
        ],
      },
    )
    expect(response).toEqual({ batchItemFailures: [] })
    expect(files.deleteFiles).toHaveBeenCalledExactlyOnceWith([
      { treeId: TREE, fileId: MILL },
      { treeId: TREE, fileId: BRIDGE },
    ])
    expect(copies.saveCopy).toHaveBeenCalledOnce()
    expect(logged.map((line) => JSON.parse(line) as unknown)).toContainEqual({
      level: 'info',
      event: 'files_deleted',
      deleted: 2,
      failed: 0,
    })
  })

  it('leaves a file alone when its item is written or changed', async () => {
    quietly()
    const files = storage()
    await handleStreamEvent(
      { copies: fakeStore(), files },
      { Records: [file('1', MILL, 'INSERT'), file('2', MILL, 'MODIFY')] },
    )
    expect(files.deleteFiles).not.toHaveBeenCalled()
  })

  it('has the batch tried again from the first file that failed', async () => {
    quietly()
    const failing = storage(() => Promise.resolve([{ treeId: TREE, fileId: BRIDGE }]))
    const Records = [file('1', MILL), file('2', BRIDGE), file('3', MILL)]
    expect(await handleStreamEvent({ copies: fakeStore(), files: failing }, { Records })).toEqual({
      batchItemFailures: [{ itemIdentifier: '2' }],
    })
  })

  it('has it tried again from the first of either when storage and saving both fail', async () => {
    const logged = quietly()
    const down = storage(() => Promise.reject(new RangeError(SECRET_NAME)))
    const edit = (sequence: string) => streamRecord(sequence, 'INSERT', item(ADA, 1, ENTRY))
    const from = async (Records: unknown[]) =>
      (await handleStreamEvent({ copies: failsToSave(), files: down }, { Records }))
        .batchItemFailures
    // Sequence numbers are long numbers: 9 comes before 10.
    expect(await from([file('9', MILL), edit('10')])).toEqual([{ itemIdentifier: '9' }])
    expect(await from([edit('9'), file('10', MILL)])).toEqual([{ itemIdentifier: '9' }])
    expect(logged.join('\n')).toContain('RangeError')
    expect(logged.join('\n')).not.toContain(SECRET_NAME)
  })
})
