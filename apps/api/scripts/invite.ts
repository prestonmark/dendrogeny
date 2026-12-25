// Adds a person to a tree until the invitation screens exist (Milestone 5). Runs with your own
// AWS credentials: AI sessions use it against dev only, and the owner runs it for prod.
// Run `pnpm invite --help` for usage.
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb'
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline/promises'
import { parseInviteArgs, USAGE, UsageError } from '../src/invite/args.ts'
import { createCognitoUserAccounts } from '../src/invite/cognito-users.ts'
import { InviteError, runInvite } from '../src/invite/invite.ts'
import { createDynamoMembershipRepository } from '../src/members/dynamodb.ts'
import { createDynamoTreeRepository } from '../src/trees/dynamodb.ts'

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
    console.log(USAGE)
    return
  }
  const options = parseInviteArgs(args)
  const tableName = `dendrogeny-${options.env}-main`
  const documents = DynamoDBDocumentClient.from(new DynamoDBClient({ region }))

  await runInvite(options, {
    users: createCognitoUserAccounts(new CognitoIdentityProviderClient({ region })),
    trees: createDynamoTreeRepository({ client: documents, tableName }),
    memberships: createDynamoMembershipRepository({ client: documents, tableName }),
    confirm: ask,
    print: (line) => {
      console.log(line)
    },
    newTreeId: randomUUID,
  })
}

try {
  await main(process.argv.slice(2))
} catch (error) {
  if (error instanceof UsageError || error instanceof InviteError) {
    console.error(error.message)
  } else {
    console.error(error instanceof Error ? `Failed: ${error.name}: ${error.message}` : error)
  }
  process.exitCode = 1
}
