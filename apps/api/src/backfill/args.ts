import { parseArgs } from 'node:util'
import { environmentSchema, UsageError, type Environment } from '../invite/args.ts'

export const BACKFILL_USAGE = `Usage: pnpm backfill-accounts --env <dev|prod>

Fills in what ADR 0012 keeps for data from before it: each member's email, from Cognito, and
each tree in the index of all trees. Prints counts only. Safe to run again.`

export interface BackfillOptions {
  env: Environment
}

export function parseBackfillArgs(args: string[]): BackfillOptions {
  let env: string | undefined
  try {
    env = parseArgs({
      args,
      strict: true,
      allowPositionals: false,
      options: { env: { type: 'string' } },
    }).values.env
  } catch (error) {
    throw new UsageError(
      error instanceof Error ? error.message : 'Invalid arguments',
      BACKFILL_USAGE,
    )
  }
  if (env === undefined) throw new UsageError('Missing --env', BACKFILL_USAGE)
  const parsed = environmentSchema.safeParse(env)
  if (!parsed.success) throw new UsageError('--env must be dev or prod', BACKFILL_USAGE)
  return { env: parsed.data }
}
