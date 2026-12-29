import { parseArgs } from 'node:util'
import { environmentSchema, UsageError, type Environment } from '../invite/args.ts'

export const RESTORE_TEST_USAGE = `Usage: pnpm restore-test --env <dev|prod> [--time <ISO time>] [--keep]

Restores the environment's table with point-in-time recovery to a temporary table, compares
the number of trees, people, families, sources and members with the live table, then deletes
the temporary table. --time restores an earlier moment, such as 2026-12-28T09:30:00-05:00; by
default it's the latest restorable time. --keep keeps the temporary table, for a real restore
(docs/runbooks/restore.md). Uses your own AWS credentials, and prints counts only.`

export interface RestoreTestOptions {
  env: Environment
  /** The moment to restore; the latest restorable time when absent. */
  time?: Date
  keep: boolean
}

/** A date and time to the minute or more, with Z or an offset: never local time. */
const ISO_TIME =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/

/** The moment, or undefined when it isn't an ISO time with a zone or names no real date. */
function parseTime(text: string): Date | undefined {
  const match = ISO_TIME.exec(text)
  if (!match) return undefined
  const time = new Date(text)
  if (Number.isNaN(time.getTime())) return undefined
  // Date accepts days such as 30 February, rolling them over: check the day exists.
  const [year, month, day] = [match[1], match[2], match[3]].map(Number) as [number, number, number]
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate()
  if (month < 1 || month > 12 || day < 1 || day > days) return undefined
  return time
}

export function parseRestoreTestArgs(args: string[]): RestoreTestOptions {
  let values: { env?: string; time?: string; keep?: boolean }
  try {
    values = parseArgs({
      args,
      strict: true,
      allowPositionals: false,
      options: {
        env: { type: 'string' },
        time: { type: 'string' },
        keep: { type: 'boolean' },
      },
    }).values
  } catch (error) {
    throw new UsageError(
      error instanceof Error ? error.message : 'Invalid arguments',
      RESTORE_TEST_USAGE,
    )
  }

  if (values.env === undefined) throw new UsageError('Missing --env', RESTORE_TEST_USAGE)
  const env = environmentSchema.safeParse(values.env)
  if (!env.success) throw new UsageError('--env must be dev or prod', RESTORE_TEST_USAGE)

  const options: RestoreTestOptions = { env: env.data, keep: values.keep === true }
  if (values.time !== undefined) {
    const time = parseTime(values.time)
    if (!time) {
      throw new UsageError(
        '--time must be an ISO time with a time zone, such as 2026-12-28T14:30:00Z',
        RESTORE_TEST_USAGE,
      )
    }
    options.time = time
  }
  return options
}
