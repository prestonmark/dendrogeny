// Makes someone the site's admin, or stops them being one (ADR 0012). Runs with your own AWS
// credentials: AI sessions use it against dev only, and the owner runs it for prod.
// Run `pnpm admin --help` for usage.
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider'
import { createInterface } from 'node:readline/promises'
import { createCognitoAdminGroups } from '../src/admin/cognito-groups.ts'
import { AdminScriptError, runAdminGrant } from '../src/admin/grant.ts'
import { ADMIN_USAGE, parseAdminArgs } from '../src/admin/script-args.ts'
import { UsageError } from '../src/invite/args.ts'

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
    console.log(ADMIN_USAGE)
    return
  }
  await runAdminGrant(parseAdminArgs(args), {
    groups: createCognitoAdminGroups(new CognitoIdentityProviderClient({ region })),
    confirm: ask,
    print: (line) => {
      console.log(line)
    },
  })
}

try {
  await main(process.argv.slice(2))
} catch (error) {
  if (error instanceof UsageError || error instanceof AdminScriptError) {
    console.error(error.message)
  } else {
    // The error's type only: Cognito's messages can quote the email.
    console.error(`Failed: ${error instanceof Error ? error.name : 'unknown error'}`)
  }
  process.exitCode = 1
}
