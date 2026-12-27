import {
  AdminDeleteUserCommand,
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
  const client: CognitoAccountClient = {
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
  }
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
