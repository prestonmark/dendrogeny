import { InvokeCommand, type InvokeCommandOutput } from '@aws-sdk/client-lambda'
import type { ClearRequest } from './event.ts'

/** Starts the clear function for a job the route has stored, without waiting for it. */
export interface ClearStarter {
  start(request: ClearRequest): Promise<void>
}

/** The subset of LambdaClient the starter uses. */
export interface LambdaInvokeClient {
  send(command: InvokeCommand): Promise<InvokeCommandOutput>
}

/**
 * Invokes the clear function asynchronously: Lambda queues the event and answers 202, and
 * retries the function twice if it fails. A repeated event does nothing (run.ts).
 */
export function createLambdaClearStarter({
  client,
  functionName,
}: {
  client: LambdaInvokeClient
  functionName: string
}): ClearStarter {
  return {
    async start(request) {
      const result = await client.send(
        new InvokeCommand({
          FunctionName: functionName,
          InvocationType: 'Event',
          Payload: new TextEncoder().encode(JSON.stringify(request)),
        }),
      )
      if (result.StatusCode !== 202) {
        throw new Error(`Lambda answered ${String(result.StatusCode)} to the clear event`)
      }
    },
  }
}
