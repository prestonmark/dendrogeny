import { ListTablesCommand } from '@aws-sdk/client-dynamodb'
import { localDynamoClient, readLocalConfig } from '../local/config.ts'

/** Before integration tests: fail at once, with a hint, when DynamoDB Local isn't running. */
export default async function checkDynamoDBLocal(): Promise<void> {
  const config = readLocalConfig({ DYNAMODB_ENDPOINT: process.env.DYNAMODB_ENDPOINT })
  const client = localDynamoClient(config)
  try {
    await client.send(new ListTablesCommand({ Limit: 1 }))
  } catch {
    throw new Error(
      `DynamoDB Local isn't reachable at ${config.endpoint}. Start it with \`pnpm dynamodb:start\` (needs Docker).`,
    )
  } finally {
    client.destroy()
  }
}
