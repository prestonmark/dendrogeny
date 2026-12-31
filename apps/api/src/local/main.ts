// `pnpm api:local`: the API on http://127.0.0.1:3001, backed by DynamoDB Local
// (`pnpm dynamodb:start`). Callers sign in with the x-test-user header instead of a token.
// Never deployed: scripts/bundle.ts keeps this folder out of every Lambda bundle.
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb'
import { createMemoryAccountDirectory } from '../accounts/memory.ts'
import { createLocalApp, startLocalServer } from './app.ts'
import type { LocalBucketFiles } from './bucket.ts'
import { LocalConfigError, localDynamoClient, readLocalConfig } from './config.ts'
import { LOCAL_ADMIN, LOCAL_EMAILS, seedLocalTree } from './seed.ts'
import { runLocalHistory } from './stream.ts'
import { ensureTable } from './table.ts'
import { TEST_GROUPS_HEADER, TEST_USER_HEADER } from './test-sign-in.ts'

async function main(): Promise<void> {
  const config = readLocalConfig(process.env)
  const dynamo = localDynamoClient(config)
  try {
    await ensureTable(dynamo, config.tableName)
  } catch (error) {
    throw new LocalConfigError(
      `Can't reach DynamoDB Local at ${config.endpoint} (${error instanceof Error ? error.name : 'error'}). Start it with \`pnpm dynamodb:start\`.`,
    )
  }
  const table = { client: DynamoDBDocumentClient.from(dynamo), tableName: config.tableName }
  const tree = await seedLocalTree(table)
  // Accounts for the local users, and any invited while it runs; emails are never sent. The
  // local admin is in the admins group, so the admin can't turn them off or delete them.
  const accounts = createMemoryAccountDirectory(LOCAL_EMAILS)
  accounts.admins.add(LOCAL_ADMIN)
  const mediaFiles: LocalBucketFiles = new Map()
  const server = await startLocalServer(
    createLocalApp(table, { transfersUrl: config.transfersUrl, mediaFiles, accounts }),
    config.port,
  )

  // Saves history copies from the table's stream, as the history function does in AWS.
  try {
    await runLocalHistory(table, mediaFiles)
  } catch {
    console.warn(
      `Table ${config.tableName} has no stream, so the history keeps no copies. Restart DynamoDB Local to make it again.`,
    )
  }

  console.log(`Local API at ${server.url}/api, using table ${config.tableName}`)
  console.log(`Sample tree ${tree.treeId}, with users ${Object.values(tree.users).join(', ')}`)
  console.log(`Try: curl -H '${TEST_USER_HEADER}: ${tree.users.owner}' ${server.url}/api/me`)
  console.log(`The site admin is ${LOCAL_ADMIN}, signed in with '${TEST_GROUPS_HEADER}: admins'`)
}

try {
  await main()
} catch (error) {
  console.error(error instanceof LocalConfigError ? error.message : error)
  process.exitCode = 1
}
