// Proves the table can be restored from point-in-time recovery (#127). Runs with your own AWS
// credentials: AI sessions use it against dev only, and the owner runs it for prod.
// Run `pnpm restore-test --help` for usage, and see docs/runbooks/restore.md.
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { UsageError } from '../src/invite/args.ts'
import { parseRestoreTestArgs, RESTORE_TEST_USAGE } from '../src/restore/args.ts'
import { createDynamoDbRestoreTables } from '../src/restore/dynamodb.ts'
import { RestoreTestError, runRestoreTest } from '../src/restore/restore-test.ts'

// The project's resources are in us-east-2 (ADR 0007).
const region = process.env.AWS_REGION ?? 'us-east-2'

async function main(args: string[]): Promise<void> {
  if (args.includes('--help') || args.includes('-h')) {
    console.log(RESTORE_TEST_USAGE)
    return
  }
  const options = parseRestoreTestArgs(args)

  // Ctrl-C once stops waiting and deletes the copy once it can; twice leaves it behind.
  const stop = new AbortController()
  const leave = new AbortController()
  const interrupted = () => {
    if (!stop.signal.aborted) {
      console.log(
        'Stopping: the temporary table is deleted once it is ready. Ctrl-C again to leave it.',
      )
      stop.abort()
    } else {
      leave.abort()
    }
  }
  process.on('SIGINT', interrupted)
  try {
    await runRestoreTest(options, {
      tables: createDynamoDbRestoreTables(new DynamoDBClient({ region })),
      region,
      now: () => new Date(),
      print: (line) => {
        console.log(line)
      },
      stop: stop.signal,
      leave: leave.signal,
    })
  } finally {
    process.off('SIGINT', interrupted)
  }
}

try {
  await main(process.argv.slice(2))
} catch (error) {
  if (error instanceof UsageError || error instanceof RestoreTestError) {
    console.error(error.message)
  } else {
    // The error's type only.
    console.error(`Failed: ${error instanceof Error ? error.name : 'unknown error'}`)
  }
  process.exitCode = 1
}
