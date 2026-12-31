import { InvokeCommand, type InvokeCommandOutput } from '@aws-sdk/client-lambda'
import { describe, expect, it, vi } from 'vitest'
import { createLambdaCloneStarter, type LambdaInvokeClient } from './starter.ts'

const REQUEST = {
  treeId: '11111111-1111-4111-8111-111111111111',
  cloneId: '22222222-2222-4222-8222-222222222222',
}

function fakeClient(statusCode: number) {
  const send = vi.fn<(command: InvokeCommand) => Promise<InvokeCommandOutput>>(() =>
    Promise.resolve({ StatusCode: statusCode, $metadata: {} }),
  )
  return { client: { send } as unknown as LambdaInvokeClient, send }
}

describe('createLambdaCloneStarter', () => {
  it('invokes the import function without waiting for it, sending only the IDs', async () => {
    const { client, send } = fakeClient(202)
    await createLambdaCloneStarter({ client, functionName: 'example-dev-import' }).start(REQUEST)

    expect(send).toHaveBeenCalledTimes(1)
    const command = send.mock.calls[0]?.[0]
    expect(command).toBeInstanceOf(InvokeCommand)
    expect(command?.input.FunctionName).toBe('example-dev-import')
    expect(command?.input.InvocationType).toBe('Event')
    const payload: unknown = JSON.parse(
      new TextDecoder().decode(command?.input.Payload as Uint8Array),
    )
    expect(payload).toEqual(REQUEST)
  })

  it("fails when Lambda doesn't accept the event", async () => {
    const { client } = fakeClient(500)
    await expect(
      createLambdaCloneStarter({ client, functionName: 'example-dev-import' }).start(REQUEST),
    ).rejects.toThrow()
  })
})
