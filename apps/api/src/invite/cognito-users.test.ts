import {
  AdminCreateUserCommand,
  AdminGetUserCommand,
  ListUserPoolsCommand,
} from '@aws-sdk/client-cognito-identity-provider'
import { describe, expect, it, vi } from 'vitest'
import { createCognitoUserAccounts, type CognitoAdminClient } from './cognito-users.ts'

type Command = AdminCreateUserCommand | AdminGetUserCommand | ListUserPoolsCommand

function fakeClient(respond: (command: Command) => unknown) {
  const send = vi.fn((command: Command) => {
    try {
      return Promise.resolve(respond(command))
    } catch (error) {
      return Promise.reject(error as Error)
    }
  })
  return { client: { send } as unknown as CognitoAdminClient, send }
}

function notFound() {
  const error = new Error('User does not exist.')
  error.name = 'UserNotFoundException'
  return error
}

describe('findUserPoolId', () => {
  it('pages through the pools to find the one with the name', async () => {
    const { client, send } = fakeClient((command) => {
      if (!(command instanceof ListUserPoolsCommand)) throw new Error('unexpected')
      return command.input.NextToken === undefined
        ? { UserPools: [{ Id: 'pool-a', Name: 'other-pool' }], NextToken: 'page-2' }
        : { UserPools: [{ Id: 'pool-b', Name: 'dendrogeny-dev-users' }] }
    })
    expect(await createCognitoUserAccounts(client).findUserPoolId('dendrogeny-dev-users')).toBe(
      'pool-b',
    )
    expect(send.mock.calls[0]?.[0].input).toEqual({ MaxResults: 60 })
    expect(send.mock.calls[1]?.[0].input).toEqual({ MaxResults: 60, NextToken: 'page-2' })
  })

  it('fails when no pool has the name', async () => {
    const { client } = fakeClient(() => ({ UserPools: [{ Id: 'pool-a', Name: 'other-pool' }] }))
    await expect(
      createCognitoUserAccounts(client).findUserPoolId('dendrogeny-dev-users'),
    ).rejects.toThrow(/dendrogeny-dev-users/)
  })

  it('fails when several pools have the name', async () => {
    const { client } = fakeClient(() => ({
      UserPools: [
        { Id: 'pool-a', Name: 'dendrogeny-dev-users' },
        { Id: 'pool-b', Name: 'dendrogeny-dev-users' },
      ],
    }))
    await expect(
      createCognitoUserAccounts(client).findUserPoolId('dendrogeny-dev-users'),
    ).rejects.toThrow(/more than one/i)
  })
})

describe('findUser', () => {
  it("returns the user's ID and status", async () => {
    const { client, send } = fakeClient(() => ({
      Username: 'abc',
      UserStatus: 'CONFIRMED',
      UserAttributes: [
        { Name: 'email', Value: 'person@example.com' },
        { Name: 'sub', Value: 'user-1' },
      ],
    }))
    expect(
      await createCognitoUserAccounts(client).findUser('pool-1', 'person@example.com'),
    ).toEqual({ userId: 'user-1', status: 'CONFIRMED' })
    const command = send.mock.calls[0]?.[0]
    expect(command).toBeInstanceOf(AdminGetUserCommand)
    expect(command?.input).toEqual({ UserPoolId: 'pool-1', Username: 'person@example.com' })
  })

  it('returns undefined when there is no such user', async () => {
    const { client } = fakeClient(() => {
      throw notFound()
    })
    expect(
      await createCognitoUserAccounts(client).findUser('pool-1', 'person@example.com'),
    ).toBeUndefined()
  })

  it('passes on other errors', async () => {
    const { client } = fakeClient(() => {
      throw new Error('throttled')
    })
    await expect(
      createCognitoUserAccounts(client).findUser('pool-1', 'person@example.com'),
    ).rejects.toThrow('throttled')
  })
})

describe('createUser', () => {
  it('creates a verified user with no password and no Cognito email', async () => {
    const { client, send } = fakeClient(() => ({
      User: {
        Username: 'abc',
        UserStatus: 'CONFIRMED',
        Attributes: [
          { Name: 'sub', Value: 'user-1' },
          { Name: 'email', Value: 'person@example.com' },
        ],
      },
    }))
    expect(
      await createCognitoUserAccounts(client).createUser('pool-1', 'person@example.com'),
    ).toEqual({ userId: 'user-1', status: 'CONFIRMED' })

    const command = send.mock.calls[0]?.[0]
    expect(command).toBeInstanceOf(AdminCreateUserCommand)
    expect(command?.input).toEqual({
      UserPoolId: 'pool-1',
      Username: 'person@example.com',
      UserAttributes: [
        { Name: 'email', Value: 'person@example.com' },
        { Name: 'email_verified', Value: 'true' },
      ],
      MessageAction: 'SUPPRESS',
    })
  })

  it('fails when Cognito returns no user ID', async () => {
    const { client } = fakeClient(() => ({ User: { Username: 'abc', Attributes: [] } }))
    await expect(
      createCognitoUserAccounts(client).createUser('pool-1', 'person@example.com'),
    ).rejects.toThrow(/sub/)
  })
})
