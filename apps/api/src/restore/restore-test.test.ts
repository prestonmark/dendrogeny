import { describe, expect, it, vi } from 'vitest'
import type { RestoreTestOptions } from './args.ts'
import {
  RestoreTestError,
  runRestoreTest,
  type RestoreTables,
  type RestoreTestDependencies,
  type TableKey,
} from './restore-test.ts'

// What `pnpm restore-test` does (#127): restore the live table to a temporary one with
// point-in-time recovery, compare counts of each kind of item, and delete the copy, even when
// something fails. It prints counts only, never what's in an item.

const NOW = new Date('2026-12-28T15:04:05.678Z')
const EARLIEST = new Date('2026-11-23T15:00:00Z')
const LATEST = new Date('2026-12-28T14:59:00Z')
const LIVE = 'dendrogeny-dev-main'
const COPY = 'dendrogeny-dev-restore-20261228-150405'

const tree = (id: string, ...sks: string[]): TableKey[] =>
  ['META', ...sks].map((sk) => ({ pk: `TREE#${id}`, sk }))

/** Two trees with people, families, sources and members, and some other items. */
const KEYS: TableKey[] = [
  ...tree('t-1', 'PERSON#p-1', 'PERSON#p-2', 'FAMILY#f-1', 'SOURCE#s-1', 'MEMBER#u-1'),
  ...tree('t-2', 'PERSON#p-3', 'MEMBER#u-1', 'MEMBER#u-2', 'IMPORT#i-1', 'INVITES#u-2'),
  { pk: 'USER#u-1', sk: 'ACCOUNT' },
  { pk: 'USER#u-2', sk: 'TREE#t-2' },
]

/** The keys one at a time, as a scan gives them. */
async function* each(keys: TableKey[]) {
  for (const key of keys) yield await Promise.resolve(key)
}

function fakes({
  live = KEYS,
  restored = KEYS,
  pointInTime = true,
}: { live?: TableKey[]; restored?: TableKey[]; pointInTime?: boolean } = {}) {
  const calls: string[] = []
  const output: string[] = []
  const tables: RestoreTables = {
    recoveryWindow: vi.fn((table: string) => {
      calls.push(`recoveryWindow ${table}`)
      return Promise.resolve(pointInTime ? { earliest: EARLIEST, latest: LATEST } : undefined)
    }),
    restore: vi.fn(({ source, target, time }: { source: string; target: string; time?: Date }) => {
      calls.push(`restore ${source} ${target} ${time?.toISOString() ?? 'latest'}`)
      return Promise.resolve(time ?? LATEST)
    }),
    waitUntilReady: vi.fn((table: string) => {
      calls.push(`waitUntilReady ${table}`)
      return Promise.resolve()
    }),
    scanKeys: vi.fn((table: string) => {
      calls.push(`scanKeys ${table}`)
      return each(table === LIVE ? live : restored)
    }),
    deleteTable: vi.fn((table: string) => {
      calls.push(`deleteTable ${table}`)
      return Promise.resolve()
    }),
  }
  const deps: RestoreTestDependencies = {
    tables,
    region: 'us-east-2',
    now: () => NOW,
    print: (line: string) => {
      output.push(line)
    },
  }
  return { deps, tables, calls, output }
}

const options = (overrides: Partial<RestoreTestOptions> = {}): RestoreTestOptions => ({
  env: 'dev',
  keep: false,
  ...overrides,
})

/** The row of the counts table for one kind of item, ignoring spacing. */
const row = (output: string[], label: string) =>
  output.find((line) => line.startsWith(label))?.split(/\s{2,}/)

describe('runRestoreTest', () => {
  it('restores the live table to a temporary one, compares counts, then deletes it', async () => {
    const { deps, calls, output } = fakes()
    await runRestoreTest(options(), deps)
    expect(calls).toEqual([
      `recoveryWindow ${LIVE}`,
      `restore ${LIVE} ${COPY} latest`,
      `waitUntilReady ${COPY}`,
      `scanKeys ${COPY}`,
      `scanKeys ${LIVE}`,
      `deleteTable ${COPY}`,
    ])
    expect(output).toContain(`Restoring ${LIVE} as of ${LATEST.toISOString()} to ${COPY}`)
    expect(output).toContain('Counts match.')
    expect(output.at(-1)).toBe(`Deleted ${COPY}`)
  })

  it('counts each kind of item by its key, and the rest as other items', async () => {
    const { deps, output } = fakes()
    await runRestoreTest(options(), deps)
    expect(row(output, 'Kind')).toEqual(['Kind', 'Restored', 'Live'])
    expect(row(output, 'Trees')).toEqual(['Trees', '2', '2'])
    expect(row(output, 'People')).toEqual(['People', '3', '3'])
    expect(row(output, 'Families')).toEqual(['Families', '1', '1'])
    expect(row(output, 'Sources')).toEqual(['Sources', '1', '1'])
    expect(row(output, 'Members')).toEqual(['Members', '3', '3'])
    expect(row(output, 'Other items')).toEqual(['Other items', '4', '4'])
  })

  it('prints counts only, never keys or IDs', async () => {
    const { deps, output } = fakes()
    await runRestoreTest(options(), deps)
    expect(output.join('\n')).not.toMatch(/t-1|p-1|u-1|PERSON#|USER#/)
  })

  it('names the copy after the environment and the UTC time it started', async () => {
    const { deps, calls } = fakes()
    await runRestoreTest(options({ env: 'prod' }), deps)
    expect(calls).toContain('recoveryWindow dendrogeny-prod-main')
    expect(calls).toContain('deleteTable dendrogeny-prod-restore-20261228-150405')
  })

  it('restores to the time asked for', async () => {
    const time = new Date('2026-12-27T12:00:00Z')
    const { deps, calls, output } = fakes()
    await runRestoreTest(options({ time }), deps)
    expect(calls).toContain(`restore ${LIVE} ${COPY} 2026-12-27T12:00:00.000Z`)
    expect(output).toContain(`Restoring ${LIVE} as of 2026-12-27T12:00:00.000Z to ${COPY}`)
  })

  it.each([
    ['before the earliest restorable time', new Date('2026-11-23T14:59:59Z')],
    ['after the latest restorable time', new Date('2026-12-28T15:00:00Z')],
  ])('refuses a time %s, creating nothing', async (_case, time) => {
    const { deps, tables } = fakes()
    const run = runRestoreTest(options({ time }), deps)
    await expect(run).rejects.toThrow(RestoreTestError)
    await expect(run).rejects.toThrow(
      `--time must be between ${EARLIEST.toISOString()} and ${LATEST.toISOString()}`,
    )
    expect(tables.restore).not.toHaveBeenCalled()
  })

  it('refuses when point-in-time recovery is off, creating nothing', async () => {
    const { deps, tables } = fakes({ pointInTime: false })
    const run = runRestoreTest(options(), deps)
    await expect(run).rejects.toThrow(`Point-in-time recovery is off for ${LIVE}`)
    expect(tables.restore).not.toHaveBeenCalled()
  })

  it('fails when counts differ at the latest time, naming the kinds, and still deletes the copy', async () => {
    const { deps, tables, output } = fakes({
      live: [...KEYS, { pk: 'TREE#t-1', sk: 'PERSON#p-4' }, { pk: 'TREE#t-2', sk: 'MEMBER#u-3' }],
    })
    const run = runRestoreTest(options(), deps)
    await expect(run).rejects.toThrow(RestoreTestError)
    await expect(run).rejects.toThrow(
      `Counts differ for people and members. If a tree changed after ${LATEST.toISOString()}, run it again.`,
    )
    expect(row(output, 'People')).toEqual(['People', '3', '4'])
    expect(tables.deleteTable).toHaveBeenCalledWith(COPY, undefined)
  })

  it('only reports differences when restoring to an earlier time, since the tree may have changed', async () => {
    const time = new Date('2026-12-01T00:00:00Z')
    const { deps, output } = fakes({ live: [...KEYS, { pk: 'TREE#t-1', sk: 'SOURCE#s-2' }] })
    await runRestoreTest(options({ time }), deps)
    expect(output).toContain(
      `Counts differ for sources, as expected if a tree changed after ${time.toISOString()}.`,
    )
  })

  it("doesn't compare other items, such as jobs and invitations, which come and go", async () => {
    const { deps, output } = fakes({ live: [...KEYS, { pk: 'TREE#t-1', sk: 'CLEAR#c-1' }] })
    await runRestoreTest(options(), deps)
    expect(row(output, 'Other items')).toEqual(['Other items', '4', '5'])
    expect(output).toContain('Counts match.')
  })

  it('fails when the copy is empty but the live table is not', async () => {
    const { deps } = fakes({ restored: [] })
    await expect(runRestoreTest(options(), deps)).rejects.toThrow(
      'Counts differ for trees, people, families, sources and members.',
    )
  })

  it('deletes the copy when waiting for it fails', async () => {
    const { deps, tables } = fakes()
    vi.mocked(tables.waitUntilReady).mockRejectedValueOnce(new Error('TimeoutError'))
    await expect(runRestoreTest(options(), deps)).rejects.toThrow('TimeoutError')
    expect(tables.deleteTable).toHaveBeenCalledWith(COPY, undefined)
  })

  it('deletes the copy when counting fails', async () => {
    const { deps, tables } = fakes()
    vi.mocked(tables.scanKeys).mockImplementationOnce(() => {
      throw new Error('ProvisionedThroughputExceededException')
    })
    await expect(runRestoreTest(options(), deps)).rejects.toThrow(
      'ProvisionedThroughputExceededException',
    )
    expect(tables.deleteTable).toHaveBeenCalledWith(COPY, undefined)
  })

  it('creates nothing to delete when the restore request itself fails', async () => {
    const { deps, tables } = fakes()
    vi.mocked(tables.restore).mockRejectedValueOnce(new Error('LimitExceededException'))
    await expect(runRestoreTest(options(), deps)).rejects.toThrow('LimitExceededException')
    expect(tables.deleteTable).not.toHaveBeenCalled()
  })

  it('stops waiting and counting when told to, then deletes the copy unless told to leave it', async () => {
    const stop = new AbortController()
    const leave = new AbortController()
    const { deps, tables } = fakes()
    await runRestoreTest(options(), { ...deps, stop: stop.signal, leave: leave.signal })
    expect(tables.waitUntilReady).toHaveBeenCalledWith(COPY, stop.signal)
    expect(tables.scanKeys).toHaveBeenCalledWith(COPY, stop.signal)
    expect(tables.scanKeys).toHaveBeenCalledWith(LIVE, stop.signal)
    expect(tables.deleteTable).toHaveBeenCalledWith(COPY, leave.signal)
  })

  it('says how to delete the copy by hand when deleting it fails', async () => {
    const { deps, tables, output } = fakes()
    vi.mocked(tables.deleteTable).mockRejectedValueOnce(new Error('AbortError'))
    await expect(runRestoreTest(options(), deps)).rejects.toThrow(
      `${COPY} wasn't deleted, and costs storage until it is.`,
    )
    expect(output).toContain(
      `Delete it with: aws dynamodb delete-table --table-name ${COPY} --region us-east-2`,
    )
  })

  it('reports the first failure when deleting the copy fails too', async () => {
    const { deps, tables, output } = fakes()
    vi.mocked(tables.waitUntilReady).mockRejectedValueOnce(new Error('TimeoutError'))
    vi.mocked(tables.deleteTable).mockRejectedValueOnce(new Error('ResourceInUseException'))
    await expect(runRestoreTest(options(), deps)).rejects.toThrow('TimeoutError')
    expect(output).toContain(
      `Delete it with: aws dynamodb delete-table --table-name ${COPY} --region us-east-2`,
    )
  })

  it('keeps the copy with --keep, saying how to delete it', async () => {
    const { deps, tables, output } = fakes()
    await runRestoreTest(options({ keep: true }), deps)
    expect(tables.deleteTable).not.toHaveBeenCalled()
    expect(output.slice(-2)).toEqual([
      `Kept ${COPY}. It costs storage until you delete it.`,
      `Delete it with: aws dynamodb delete-table --table-name ${COPY} --region us-east-2`,
    ])
  })
})
