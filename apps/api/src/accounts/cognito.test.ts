import {
  AdminCreateUserCommand,
  AdminDeleteUserCommand,
  AdminGetUserCommand,
  ListUsersCommand,
  type UserType,
} from '@aws-sdk/client-cognito-identity-provider'
import { describe, expect, it } from 'vitest'
import { createCognitoAccountDirectory, type CognitoAccountClient } from './cognito.ts'

// Accounts in Cognito, found by user ID (`sub`) and deleted (ADR 0012, #117).

const POOL = 'us-east-2_pool'
const USER = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'

/** A fake client holding some users, recording each command it's sent. */
function fakeClient(users: UserType[]) {
  const sent: (ListUsersCommand | AdminDeleteUserCommand)[] = []
  // The client's other commands aren't sent in these tests.
  const client = {
    send(command: ListUsersCommand | AdminDeleteUserCommand) {
      sent.push(command)
      if (command instanceof ListUsersCommand) {
        const sub = /^sub = "(.*)"$/.exec(command.input.Filter ?? '')?.[1]
        const found = users.filter((user) =>
          user.Attributes?.some((attribute) => attribute.Name === 'sub' && attribute.Value === sub),
        )
        return Promise.resolve({ Users: found, $metadata: {} })
      }
      return Promise.resolve({ $metadata: {} })
    },
  } as unknown as CognitoAccountClient
  return { client, sent }
}

const user: UserType = {
  Username: 'generated-username',
  Attributes: [
    { Name: 'sub', Value: USER },
    { Name: 'email', Value: 'person@example.com' },
  ],
}

describe('createCognitoAccountDirectory', () => {
  it("finds an account's email by its user ID, in the one pool", async () => {
    const { client, sent } = fakeClient([user])
    const accounts = createCognitoAccountDirectory({ client, userPoolId: POOL })
    expect(await accounts.emailOf(USER)).toBe('person@example.com')
    expect(sent[0]?.input).toEqual({ UserPoolId: POOL, Filter: `sub = "${USER}"`, Limit: 1 })
  })

  it('finds nothing for an account that has gone', async () => {
    const { client } = fakeClient([])
    const accounts = createCognitoAccountDirectory({ client, userPoolId: POOL })
    expect(await accounts.emailOf(USER)).toBeUndefined()
  })

  it('deletes an account by its username, found by user ID', async () => {
    const { client, sent } = fakeClient([user])
    const accounts = createCognitoAccountDirectory({ client, userPoolId: POOL })
    await accounts.deleteAccount(USER)
    const deletes = sent.filter((command) => command instanceof AdminDeleteUserCommand)
    expect(deletes.map((command) => command.input)).toEqual([
      { UserPoolId: POOL, Username: 'generated-username' },
    ])
  })

  it('is done at once for an account that has already gone', async () => {
    const { client, sent } = fakeClient([])
    const accounts = createCognitoAccountDirectory({ client, userPoolId: POOL })
    await accounts.deleteAccount(USER)
    expect(sent.some((command) => command instanceof AdminDeleteUserCommand)).toBe(false)
  })

  it.each(['', 'not-a-uuid', `${USER}" or email ^= "`])(
    'refuses a user ID that is not a Cognito sub (%s), before asking Cognito',
    async (userId) => {
      const { client, sent } = fakeClient([user])
      const accounts = createCognitoAccountDirectory({ client, userPoolId: POOL })
      await expect(accounts.emailOf(userId)).rejects.toThrow()
      await expect(accounts.deleteAccount(userId)).rejects.toThrow()
      expect(sent).toEqual([])
    },
  )
})

describe('finding and creating accounts by email (#118)', () => {
  /** A fake that knows one email, and creates users with a fixed sub. */
  function emailClient(known: Record<string, string>) {
    const sent: (AdminGetUserCommand | AdminCreateUserCommand)[] = []
    const client = {
      send(command: AdminGetUserCommand | AdminCreateUserCommand) {
        sent.push(command)
        if (command instanceof AdminGetUserCommand) {
          const sub = known[command.input.Username ?? '']
          if (sub === undefined) {
            return Promise.reject(
              Object.assign(new Error('User does not exist.'), { name: 'UserNotFoundException' }),
            )
          }
          return Promise.resolve({ UserAttributes: [{ Name: 'sub', Value: sub }], $metadata: {} })
        }
        return Promise.resolve({
          User: { Attributes: [{ Name: 'sub', Value: USER }] },
          $metadata: {},
        })
      },
    } as unknown as CognitoAccountClient
    return { client, sent }
  }

  it("finds an account's user ID by its email, which the pool takes as a username", async () => {
    const { client, sent } = emailClient({ 'person@example.com': USER })
    const accounts = createCognitoAccountDirectory({ client, userPoolId: POOL })
    expect(await accounts.findByEmail('person@example.com')).toBe(USER)
    expect(sent[0]?.input).toEqual({ UserPoolId: POOL, Username: 'person@example.com' })
  })

  it('finds nothing for an address with no account', async () => {
    const { client } = emailClient({})
    const accounts = createCognitoAccountDirectory({ client, userPoolId: POOL })
    expect(await accounts.findByEmail('nobody@example.com')).toBeUndefined()
  })

  it('creates an account with a verified email, no password and no message from Cognito', async () => {
    const { client, sent } = emailClient({})
    const accounts = createCognitoAccountDirectory({ client, userPoolId: POOL })
    expect(await accounts.createAccount('new@example.com')).toBe(USER)
    expect(sent[0]?.input).toEqual({
      UserPoolId: POOL,
      Username: 'new@example.com',
      UserAttributes: [
        { Name: 'email', Value: 'new@example.com' },
        { Name: 'email_verified', Value: 'true' },
      ],
      MessageAction: 'SUPPRESS',
    })
  })
})

describe('accounts for the admin (#123)', () => {
  const created = new Date('2026-12-27T10:00:00.000Z')
  const listed: UserType = { ...user, UserCreateDate: created, Enabled: true }

  /** A client whose ListUsers answers the pages given in turn, recording what it was asked. */
  function pagingClient(pages: { Users: UserType[]; PaginationToken?: string }[]) {
    const asked: ListUsersCommand[] = []
    const client = {
      send(command: ListUsersCommand) {
        asked.push(command)
        return Promise.resolve({ ...pages[asked.length - 1], $metadata: {} })
      },
    } as unknown as CognitoAccountClient
    return { client, asked }
  }

  it('lists a page of accounts, with the cursor Cognito gives for the next', async () => {
    const disabled: UserType = {
      Username: 'other-username',
      Attributes: [{ Name: 'sub', Value: '1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e' }],
      UserCreateDate: created,
      Enabled: false,
    }
    const { client, asked } = pagingClient([
      { Users: [listed, disabled], PaginationToken: 'next-page' },
    ])
    const accounts = createCognitoAccountDirectory({ client, userPoolId: POOL })
    expect(await accounts.listAccounts({ limit: 2 })).toEqual({
      accounts: [
        {
          userId: USER,
          email: 'person@example.com',
          createdAt: '2026-12-27T10:00:00.000Z',
          enabled: true,
        },
        {
          userId: '1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e',
          createdAt: '2026-12-27T10:00:00.000Z',
          enabled: false,
        },
      ],
      nextCursor: 'next-page',
    })
    expect(asked[0]?.input).toEqual({ UserPoolId: POOL, Limit: 2 })
  })

  it('asks for the page after the cursor, and gives none after the last', async () => {
    const { client, asked } = pagingClient([{ Users: [listed] }])
    const accounts = createCognitoAccountDirectory({ client, userPoolId: POOL })
    expect(await accounts.listAccounts({ limit: 2, cursor: 'next-page' })).not.toHaveProperty(
      'nextCursor',
    )
    expect(asked[0]?.input).toEqual({ UserPoolId: POOL, Limit: 2, PaginationToken: 'next-page' })
  })

  it('reads one account by its user ID', async () => {
    const { client } = fakeClient([listed])
    const accounts = createCognitoAccountDirectory({ client, userPoolId: POOL })
    expect(await accounts.getAccount(USER)).toEqual({
      userId: USER,
      email: 'person@example.com',
      createdAt: '2026-12-27T10:00:00.000Z',
      enabled: true,
    })
  })

  it('finds no account for an ID that is not a Cognito user ID, without asking', async () => {
    const { client, sent } = fakeClient([listed])
    const accounts = createCognitoAccountDirectory({ client, userPoolId: POOL })
    expect(await accounts.getAccount('local-owner')).toBeUndefined()
    expect(sent).toEqual([])
  })
})
