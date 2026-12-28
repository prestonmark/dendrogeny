import { randomUUID } from 'node:crypto'
import { GetCommand } from '@aws-sdk/lib-dynamodb'
import { afterAll, describe, expect, it } from 'vitest'
import { createTestTable } from '../testing/dynamodb.ts'
import { createDynamoSignInRepository } from './dynamodb.ts'

// Whether an account's sign-in is off, as the API sees it (ADR 0012, #124): an item that the
// middleware reads on every request, so the API refuses tokens Cognito has already issued.

const table = await createTestTable()
afterAll(() => table.drop())

const signIns = createDynamoSignInRepository(table)
const AT = new Date('2026-12-27T12:00:00.000Z')

async function stored(userId: string) {
  const result = await table.client.send(
    new GetCommand({ TableName: table.tableName, Key: { PK: `USER#${userId}`, SK: 'ACCOUNT' } }),
  )
  return result.Item
}

describe('DynamoDB sign-in, against DynamoDB Local', () => {
  it('has sign-in on for anyone it has no item for', async () => {
    expect(await signIns.isSignInOff(randomUUID())).toBe(false)
  })

  it('turns sign-in off with an item for the account, saying when and by whom', async () => {
    const userId = randomUUID()
    const adminId = randomUUID()
    await signIns.turnOff(userId, adminId, AT)
    expect(await signIns.isSignInOff(userId)).toBe(true)
    expect(await stored(userId)).toEqual({
      PK: `USER#${userId}`,
      SK: 'ACCOUNT',
      signInOff: true,
      turnedOffAt: AT.toISOString(),
      turnedOffBy: adminId,
    })
  })

  it('turns sign-in on by removing the item', async () => {
    const userId = randomUUID()
    await signIns.turnOff(userId, randomUUID(), AT)
    await signIns.turnOn(userId)
    expect(await signIns.isSignInOff(userId)).toBe(false)
    expect(await stored(userId)).toBeUndefined()
  })

  it('can do either again, and touches only that account', async () => {
    const userId = randomUUID()
    const other = randomUUID()
    await signIns.turnOff(other, randomUUID(), AT)

    await signIns.turnOn(userId)
    await signIns.turnOff(userId, randomUUID(), AT)
    await signIns.turnOff(userId, randomUUID(), AT)
    expect(await signIns.isSignInOff(userId)).toBe(true)
    await signIns.turnOn(userId)
    await signIns.turnOn(userId)
    expect(await signIns.isSignInOff(userId)).toBe(false)
    expect(await signIns.isSignInOff(other)).toBe(true)
  })

  it('stays out of the user index, so it is never listed as a membership', async () => {
    const userId = randomUUID()
    await signIns.turnOff(userId, randomUUID(), AT)
    const item = await stored(userId)
    expect(item).not.toHaveProperty('GSI1PK')
    expect(item).not.toHaveProperty('GSI1SK')
  })
})
