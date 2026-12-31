import { InvokeCommand, type InvokeCommandOutput } from '@aws-sdk/client-lambda'

/** The subset of LambdaClient a starter uses. */
export interface LambdaInvokeClient {
  send(command: InvokeCommand): Promise<InvokeCommandOutput>
}

export interface LambdaStarterOptions {
  client: LambdaInvokeClient
  functionName: string
}

/**
 * Starts a background job by invoking its function asynchronously: Lambda queues the event and
 * answers 202, and retries the function twice if it fails. Each job makes sure a repeated event
 * does nothing.
 */
export function createLambdaStarter({ client, functionName }: LambdaStarterOptions) {
  return {
    async start(request: object): Promise<void> {
      const result = await client.send(
        new InvokeCommand({
          FunctionName: functionName,
          InvocationType: 'Event',
          Payload: new TextEncoder().encode(JSON.stringify(request)),
        }),
      )
      if (result.StatusCode !== 202) {
        throw new Error(`Lambda answered ${String(result.StatusCode)} to the event`)
      }
    },
  }
}
