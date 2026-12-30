import { randomUUID } from 'node:crypto'
import { GetCommand } from '@aws-sdk/lib-dynamodb'
import { afterAll, describe, expect, it } from 'vitest'
import { createDynamoSignInRepository } from '../sign-in/dynamodb.ts'
import { createTestTable } from '../testing/dynamodb.ts'
import { createDynamoNameRepository } from './dynamodb.ts'

// Each account's display name (#171, ADR 0012), on the account's own item, USER#<userId> /
// ACCOUNT, which also marks sign-in turned off (#124). Each keeps the other: the item goes only
// once it holds neither.

const table = await createTestTable()
afterAll(() => table.drop())

const names = createDynamoNameRepository(table)
const signIns = createDynamoSignInRepository(table)
const AT = new Date('2026-12-30T12:00:00.000Z')

async function stored(userId: string) {
  const result = await table.client.send(
    new GetCommand({ TableName: table.tableName, Key: { PK: `USER#${userId}`, SK: 'ACCOUNT' } }),
  )
  return result.Item
}

describe('DynamoDB display names, against DynamoDB Local', () => {
  it('has no name for anyone who has not set one', async () => {
    expect(await names.getName(randomUUID())).toBeUndefined()
  })

  it("sets the name on the account's item, outside every index", async () => {
    const userId = randomUUID()
    await names.setName(userId, 'Rowan Quince')
    expect(await names.getName(userId)).toBe('Rowan Quince')
    expect(await stored(userId)).toEqual({
      PK: `USER#${userId}`,
      SK: 'ACCOUNT',
      displayName: 'Rowan Quince',
    })
  })

  it('changes it, and touches only that account', async () => {
    const userId = randomUUID()
    const other = randomUUID()
    await names.setName(other, 'Willow Quince')
    await names.setName(userId, 'Rowan Quince')
    await names.setName(userId, 'Rowan Q.')
    expect(await names.getName(userId)).toBe('Rowan Q.')
    expect(await names.getName(other)).toBe('Willow Quince')
  })

  it('clears it with null, removing the item once nothing else is on it', async () => {
    const userId = randomUUID()
    await names.setName(userId, 'Rowan Quince')
    await names.setName(userId, null)
    expect(await names.getName(userId)).toBeUndefined()
    expect(await stored(userId)).toBeUndefined()
    // Clearing again changes nothing.
    await names.setName(userId, null)
    expect(await stored(userId)).toBeUndefined()
  })
})

describe('the name and the sign-in mark share the item', () => {
  it('keeps sign-in off when a name is set or cleared', async () => {
    const userId = randomUUID()
    const adminId = randomUUID()
    await signIns.turnOff(userId, adminId, AT)
    await names.setName(userId, 'Rowan Quince')
    expect(await signIns.isSignInOff(userId)).toBe(true)
    await names.setName(userId, null)
    expect(await signIns.isSignInOff(userId)).toBe(true)
    expect(await stored(userId)).toEqual({
      PK: `USER#${userId}`,
      SK: 'ACCOUNT',
      signInOff: true,
      turnedOffAt: AT.toISOString(),
      turnedOffBy: adminId,
    })
  })

  it('keeps the name when sign-in is turned off and on again', async () => {
    const userId = randomUUID()
    await names.setName(userId, 'Rowan Quince')
    await signIns.turnOff(userId, randomUUID(), AT)
    expect(await names.getName(userId)).toBe('Rowan Quince')
    await signIns.turnOn(userId)
    expect(await signIns.isSignInOff(userId)).toBe(false)
    expect(await stored(userId)).toEqual({
      PK: `USER#${userId}`,
      SK: 'ACCOUNT',
      displayName: 'Rowan Quince',
    })
  })

  it('still removes the item when sign-in is turned on for someone with no name', async () => {
    const userId = randomUUID()
    await signIns.turnOff(userId, randomUUID(), AT)
    await signIns.turnOn(userId)
    expect(await stored(userId)).toBeUndefined()
  })
})
