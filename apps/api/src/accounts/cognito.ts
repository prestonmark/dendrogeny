import {
  AdminCreateUserCommand,
  AdminDeleteUserCommand,
  AdminDisableUserCommand,
  AdminEnableUserCommand,
  AdminGetUserCommand,
  AdminListGroupsForUserCommand,
  AdminUserGlobalSignOutCommand,
  ListUsersCommand,
  type AdminCreateUserCommandOutput,
  type AdminDeleteUserCommandOutput,
  type AdminDisableUserCommandOutput,
  type AdminEnableUserCommandOutput,
  type AdminGetUserCommandOutput,
  type AdminListGroupsForUserCommandOutput,
  type AdminUserGlobalSignOutCommandOutput,
  type AttributeType,
  type ListUsersCommandOutput,
  type UserType,
} from '@aws-sdk/client-cognito-identity-provider'
import { ADMIN_GROUP } from '../auth/groups.ts'
import { InvalidCursorError } from '../paging.ts'
import type { Account, AccountDirectory } from './directory.ts'

/** The subset of CognitoIdentityProviderClient used here, so tests can fake it. */
export interface CognitoAccountClient {
  send(command: ListUsersCommand): Promise<ListUsersCommandOutput>
  send(command: AdminGetUserCommand): Promise<AdminGetUserCommandOutput>
  send(command: AdminCreateUserCommand): Promise<AdminCreateUserCommandOutput>
  send(command: AdminListGroupsForUserCommand): Promise<AdminListGroupsForUserCommandOutput>
  // One signature for these: their inputs and outputs have the same shape, so TypeScript can't
  // tell them apart.
  send(
    command:
      | AdminDeleteUserCommand
      | AdminDisableUserCommand
      | AdminEnableUserCommand
      | AdminUserGlobalSignOutCommand,
  ): Promise<
    | AdminDeleteUserCommandOutput
    | AdminDisableUserCommandOutput
    | AdminEnableUserCommandOutput
    | AdminUserGlobalSignOutCommandOutput
  >
}

export interface CognitoAccountOptions {
  client: CognitoAccountClient
  userPoolId: string
}

/** Cognito's user IDs are lowercase UUIDs. Anything else could change the ListUsers filter. */
const SUB = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const isUserNotFound = (error: unknown) =>
  error instanceof Error && error.name === 'UserNotFoundException'

/** A Cognito user as the admin sees them. */
function toAccount(user: UserType): Account {
  const email = user.Attributes?.find((attribute) => attribute.Name === 'email')?.Value
  return {
    userId: subOf(user.Attributes),
    ...(email !== undefined && { email }),
    ...(user.UserCreateDate !== undefined && { createdAt: user.UserCreateDate.toISOString() }),
    enabled: user.Enabled !== false,
  }
}

/** The user's `sub` from their attributes. */
function subOf(attributes: AttributeType[] | undefined): string {
  const sub = attributes?.find((attribute) => attribute.Name === 'sub')?.Value
  if (sub === undefined) throw new Error('Cognito user has no sub')
  return sub
}

/**
 * Accounts in one Cognito user pool. A pool that signs people in by email gives each user a
 * username of its own, so users are found by `sub` with ListUsers, then deleted by username.
 * The pool takes an email in place of a username, so finding one by email needs no filter.
 */
export function createCognitoAccountDirectory({
  client,
  userPoolId,
}: CognitoAccountOptions): AccountDirectory {
  async function find(userId: string): Promise<UserType | undefined> {
    if (!SUB.test(userId)) throw new Error('Not a Cognito user ID')
    const result = await client.send(
      new ListUsersCommand({ UserPoolId: userPoolId, Filter: `sub = "${userId}"`, Limit: 1 }),
    )
    return result.Users?.[0]
  }

  return {
    async emailOf(userId) {
      const user = await find(userId)
      return user?.Attributes?.find((attribute) => attribute.Name === 'email')?.Value
    },

    async deleteAccount(userId) {
      const user = await find(userId)
      if (!user?.Username) return
      try {
        await client.send(
          new AdminDeleteUserCommand({ UserPoolId: userPoolId, Username: user.Username }),
        )
      } catch (error) {
        // Deleted by someone else between the lookup and now.
        if (isUserNotFound(error)) return
        throw error
      }
    },

    async findByEmail(email) {
      try {
        const user = await client.send(
          new AdminGetUserCommand({ UserPoolId: userPoolId, Username: email }),
        )
        return subOf(user.UserAttributes)
      } catch (error) {
        if (isUserNotFound(error)) return undefined
        throw error
      }
    },

    async listAccounts({ cursor, limit }) {
      let page
      try {
        page = await client.send(
          new ListUsersCommand({
            UserPoolId: userPoolId,
            Limit: limit,
            ...(cursor !== undefined && { PaginationToken: cursor }),
          }),
        )
      } catch (error) {
        // Cognito's answer to a token it didn't give.
        if (
          cursor !== undefined &&
          error instanceof Error &&
          error.name === 'InvalidParameterException'
        ) {
          throw new InvalidCursorError()
        }
        throw error
      }
      const next = page.PaginationToken
      return {
        accounts: (page.Users ?? []).map(toAccount),
        ...(next !== undefined && { nextCursor: next }),
      }
    },

    async getAccount(userId) {
      // Not a Cognito user ID, so no account has it.
      if (!SUB.test(userId)) return undefined
      const user = await find(userId)
      return user && toAccount(user)
    },

    async setSignIn(userId, enabled) {
      const user = await find(userId)
      if (!user?.Username) return
      const input = { UserPoolId: userPoolId, Username: user.Username }
      if (enabled) {
        await client.send(new AdminEnableUserCommand(input))
        return
      }
      // Disabled first, so no new sign-in starts; then every refresh token is revoked. Access
      // tokens already issued stay valid until they expire, which the API's own mark covers.
      await client.send(new AdminDisableUserCommand(input))
      await client.send(new AdminUserGlobalSignOutCommand(input))
    },

    async isAdmin(userId) {
      const user = await find(userId)
      if (!user?.Username) return false
      let nextToken: string | undefined
      do {
        const page = await client.send(
          new AdminListGroupsForUserCommand({
            UserPoolId: userPoolId,
            Username: user.Username,
            ...(nextToken !== undefined && { NextToken: nextToken }),
          }),
        )
        if (page.Groups?.some((group) => group.GroupName === ADMIN_GROUP)) return true
        nextToken = page.NextToken
      } while (nextToken !== undefined)
      return false
    },

    async createAccount(email) {
      const result = await client.send(
        new AdminCreateUserCommand({
          UserPoolId: userPoolId,
          Username: email,
          UserAttributes: [
            { Name: 'email', Value: email },
            { Name: 'email_verified', Value: 'true' },
          ],
          MessageAction: 'SUPPRESS',
        }),
      )
      return subOf(result.User?.Attributes)
    },
  }
}
