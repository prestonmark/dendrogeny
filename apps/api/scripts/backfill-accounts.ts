// Fills in member emails and the index of all trees for data from before ADR 0012 (#117).
// Runs with your own AWS credentials: AI sessions use it against dev only, and the owner runs
// it for prod. Run `pnpm backfill-accounts --help` for usage.
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb'
import { createInterface } from 'node:readline/promises'
import { createCognitoAccountDirectory } from '../src/accounts/cognito.ts'
import { BACKFILL_USAGE, parseBackfillArgs } from '../src/backfill/args.ts'
import { BackfillError, runBackfill } from '../src/backfill/backfill.ts'
import { UsageError } from '../src/invite/args.ts'
import { createCognitoUserAccounts } from '../src/invite/cognito-users.ts'

// The project's resources are in us-east-2 (ADR 0007).
const region = process.env.AWS_REGION ?? 'us-east-2'

async function ask(question: string): Promise<string> {
  const prompt = createInterface({ input: process.stdin, output: process.stdout })
  try {
    return await prompt.question(question)
  } finally {
    prompt.close()
  }
}

async function main(args: string[]): Promise<void> {
  if (args.includes('--help') || args.includes('-h')) {
    console.log(BACKFILL_USAGE)
    return
  }
  const options = parseBackfillArgs(args)
  const cognito = new CognitoIdentityProviderClient({ region })
  const userPoolId = await createCognitoUserAccounts(cognito).findUserPoolId(
    `dendrogeny-${options.env}-users`,
  )

  await runBackfill(options, {
    client: DynamoDBDocumentClient.from(new DynamoDBClient({ region })),
    tableName: `dendrogeny-${options.env}-main`,
    accounts: createCognitoAccountDirectory({ client: cognito, userPoolId }),
    confirm: ask,
    print: (line) => {
      console.log(line)
    },
  })
}

try {
  await main(process.argv.slice(2))
} catch (error) {
  if (error instanceof UsageError || error instanceof BackfillError) {
    console.error(error.message)
  } else {
    console.error(error instanceof Error ? `Failed: ${error.name}` : 'Failed')
  }
  process.exitCode = 1
}
