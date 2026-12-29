import type { RestoreTestOptions } from './args.ts'

/** A problem the person running the script can act on. */
export class RestoreTestError extends Error {
  override name = 'RestoreTestError'
}

/** An item's key: all the restore test reads, so nothing in an item is seen. */
export interface TableKey {
  pk: string
  sk: string
}

/** What the restore test needs of DynamoDB. */
export interface RestoreTables {
  /** The times point-in-time recovery can restore, or undefined when it's off. */
  recoveryWindow: (table: string) => Promise<{ earliest: Date; latest: Date } | undefined>
  /** Starts restoring source to a new table; the latest restorable time without a time. */
  restore: (request: { source: string; target: string; time?: Date }) => Promise<Date | undefined>
  /** Resolves once the restored table can be read. */
  waitUntilReady: (table: string, signal?: AbortSignal) => Promise<void>
  /** Every item's key, page by page. */
  scanKeys: (table: string, signal?: AbortSignal) => AsyncIterable<TableKey>
  /** Deletes the table, once it's ready if it's still being restored. */
  deleteTable: (table: string, signal?: AbortSignal) => Promise<void>
}

export interface RestoreTestDependencies {
  tables: RestoreTables
  /** For the command that deletes a table left behind. */
  region: string
  now: () => Date
  /** Shows a line of output: counts and table names only. */
  print: (line: string) => void
  /** Stops waiting and counting; the copy is still deleted. */
  stop?: AbortSignal
  /** Stops deleting the copy, leaving it behind. */
  leave?: AbortSignal
}

/** The kinds compared, by the start of their sort key under a tree. */
const KINDS = [
  { label: 'Trees', name: 'trees', matches: (sk: string) => sk === 'META' },
  { label: 'People', name: 'people', matches: (sk: string) => sk.startsWith('PERSON#') },
  { label: 'Families', name: 'families', matches: (sk: string) => sk.startsWith('FAMILY#') },
  { label: 'Sources', name: 'sources', matches: (sk: string) => sk.startsWith('SOURCE#') },
  { label: 'Members', name: 'members', matches: (sk: string) => sk.startsWith('MEMBER#') },
] as const

interface Counts {
  kinds: number[]
  /** Jobs, invitations, accounts and indexes: they come and go, so aren't compared. */
  other: number
}

async function countItems(keys: AsyncIterable<TableKey>): Promise<Counts> {
  const counts: Counts = { kinds: KINDS.map(() => 0), other: 0 }
  for await (const { pk, sk } of keys) {
    const index = pk.startsWith('TREE#') ? KINDS.findIndex((kind) => kind.matches(sk)) : -1
    if (index === -1) counts.other += 1
    else counts.kinds[index] = (counts.kinds[index] ?? 0) + 1
  }
  return counts
}

/** "a", "a and b", "a, b and c". */
function listOf(names: string[]): string {
  return names.length <= 1
    ? names.join('')
    : `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`
}

/** 2026-12-28T15:04:05Z as 20261228-150405. */
const stamp = (time: Date) =>
  time
    .toISOString()
    .replace(/\.\d+Z$/, '')
    .replace(/[-:]/g, '')
    .replace('T', '-')

/**
 * Proves the table can be restored (#127): restores it with point-in-time recovery to a
 * temporary table, compares counts of each kind of item with the live table, and deletes the
 * copy, even when something fails, unless asked to keep it. It reads keys only and prints
 * counts only, never what's in an item.
 */
export async function runRestoreTest(
  { env, time, keep }: RestoreTestOptions,
  deps: RestoreTestDependencies,
): Promise<void> {
  const { tables, print, stop, leave } = deps
  const source = `dendrogeny-${env}-main`
  const target = `dendrogeny-${env}-restore-${stamp(deps.now())}`
  const deleteCommand = `Delete it with: aws dynamodb delete-table --table-name ${target} --region ${deps.region}`

  const window = await tables.recoveryWindow(source)
  if (!window) throw new RestoreTestError(`Point-in-time recovery is off for ${source}.`)
  if (time && (time < window.earliest || time > window.latest)) {
    throw new RestoreTestError(
      `--time must be between ${window.earliest.toISOString()} and ${window.latest.toISOString()}.`,
    )
  }

  const restoredAt = (await tables.restore({ source, target, ...(time && { time }) })) ?? time
  const asOf = restoredAt?.toISOString() ?? 'the latest restorable time'
  print(`Restoring ${source} as of ${asOf} to ${target}`)

  /** Waits for the copy and compares its counts with the live table's. */
  async function compare() {
    print('Waiting for it to be ready: this can take half an hour or more.')
    await tables.waitUntilReady(target, stop)
    const restored = await countItems(tables.scanKeys(target, stop))
    const live = await countItems(tables.scanKeys(source, stop))

    const line = (label: string, a: string | number, b: string | number) =>
      `${label.padEnd(12)}${String(a).padStart(10)}${String(b).padStart(10)}`
    print(line('Kind', 'Restored', 'Live'))
    KINDS.forEach((kind, index) => {
      print(line(kind.label, restored.kinds[index] ?? 0, live.kinds[index] ?? 0))
    })
    print(line('Other items', restored.other, live.other))
    print('Other items, such as jobs and invitations, come and go, so they are not compared.')

    const differ = KINDS.filter((_kind, index) => restored.kinds[index] !== live.kinds[index])
    const names = listOf(differ.map((kind) => kind.name))
    if (differ.length === 0) {
      print('Counts match.')
    } else if (time) {
      print(`Counts differ for ${names}, as expected if a tree changed after ${asOf}.`)
    } else {
      throw new RestoreTestError(
        `Counts differ for ${names}. If a tree changed after ${asOf}, run it again.`,
      )
    }
  }

  /** Deletes the copy unless it's to be kept; false when it was left behind. */
  async function cleanUp(): Promise<boolean> {
    if (keep) {
      print(`Kept ${target}. It costs storage until you delete it.`)
      print(deleteCommand)
      return true
    }
    try {
      await tables.deleteTable(target, leave)
      print(`Deleted ${target}`)
      return true
    } catch {
      print(deleteCommand)
      return false
    }
  }

  // The copy is deleted whatever happens while comparing; the first failure is the one reported.
  let failure: { error: unknown } | undefined
  try {
    await compare()
  } catch (error) {
    failure = { error }
  }
  const deleted = await cleanUp()
  if (failure) throw failure.error
  if (!deleted) {
    throw new RestoreTestError(`${target} wasn't deleted, and costs storage until it is.`)
  }
}
