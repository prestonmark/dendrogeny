import {
  AdminAddUserToGroupCommand,
  AdminGetUserCommand,
  AdminListGroupsForUserCommand,
  AdminRemoveUserFromGroupCommand,
  ListUserPoolsCommand,
} from '@aws-sdk/client-cognito-identity-provider'
import { describe, expect, it, vi } from 'vitest'
import { createCognitoAdminGroups, type CognitoGroupsClient } from './cognito-groups.ts'

// The Cognito calls behind `pnpm admin` (#122), made with the owner's own credentials.

type Command =
  | AdminAddUserToGroupCommand
  | AdminGetUserCommand
  | AdminListGroupsForUserCommand
  | AdminRemoveUserFromGroupCommand
  | ListUserPoolsCommand

function fakeClient(respond: (command: Command) => unknown) {
  const send = vi.fn((command: Command) => {
    try {
      return Promise.resolve(respond(command))
    } catch (error) {
      return Promise.reject(error as Error)
    }
  })
  return { groups: createCognitoAdminGroups({ send } as unknown as CognitoGroupsClient), send }
}

describe('createCognitoAdminGroups', () => {
  it('finds the pool by name', async () => {
    const { groups } = fakeClient(() => ({
      UserPools: [
        { Id: 'pool-a', Name: 'other' },
        { Id: 'pool-b', Name: 'dendrogeny-dev-users' },
      ],
    }))
    expect(await groups.findUserPoolId('dendrogeny-dev-users')).toBe('pool-b')
  })

  it('finds a user by email, with their user ID and their own username', async () => {
    const { groups, send } = fakeClient(() => ({
      Username: 'username-1',
      UserAttributes: [
        { Name: 'sub', Value: 'user-1' },
        { Name: 'email', Value: 'person@example.com' },
      ],
    }))
    expect(await groups.findUser('pool-1', 'person@example.com')).toEqual({
      userId: 'user-1',
      username: 'username-1',
    })
    expect(send.mock.calls[0]?.[0].input).toEqual({
      UserPoolId: 'pool-1',
      Username: 'person@example.com',
    })
  })

  it('finds no user for an email with no account', async () => {
    const { groups } = fakeClient(() => {
      const error = new Error('User does not exist.')
      error.name = 'UserNotFoundException'
      throw error
    })
    expect(await groups.findUser('pool-1', 'person@example.com')).toBeUndefined()
  })

  it("lists a user's groups across pages", async () => {
    const { groups, send } = fakeClient((command) =>
      (command.input as { NextToken?: string }).NextToken === undefined
        ? { Groups: [{ GroupName: 'others' }], NextToken: 'page-2' }
        : { Groups: [{ GroupName: 'admins' }] },
    )
    expect(await groups.groupsOf('pool-1', 'username-1')).toEqual(['others', 'admins'])
    expect(send.mock.calls[0]?.[0]).toBeInstanceOf(AdminListGroupsForUserCommand)
    expect(send.mock.calls[0]?.[0].input).toEqual({ UserPoolId: 'pool-1', Username: 'username-1' })
  })

  it('adds and removes a user', async () => {
    const { groups, send } = fakeClient(() => ({}))
    await groups.addToGroup('pool-1', 'username-1', 'admins')
    await groups.removeFromGroup('pool-1', 'username-1', 'admins')
    const [add, remove] = send.mock.calls.map(([command]) => command)
    expect(add).toBeInstanceOf(AdminAddUserToGroupCommand)
    expect(remove).toBeInstanceOf(AdminRemoveUserFromGroupCommand)
    for (const command of [add, remove]) {
      expect(command?.input).toEqual({
        UserPoolId: 'pool-1',
        Username: 'username-1',
        GroupName: 'admins',
      })
    }
  })
})
