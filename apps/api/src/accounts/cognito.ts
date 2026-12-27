import {
  AdminDeleteUserCommand,
  ListUsersCommand,
  type AdminDeleteUserCommandOutput,
  type ListUsersCommandOutput,
  type UserType,
} from '@aws-sdk/client-cognito-identity-provider'
import type { AccountDirectory } from './directory.ts'

/** The subset of CognitoIdentityProviderClient used here, so tests can fake it. */
export interface CognitoAccountClient {
  send(command: ListUsersCommand): Promise<ListUsersCommandOutput>
  send(command: AdminDeleteUserCommand): Promise<AdminDeleteUserCommandOutput>
}

export interface CognitoAccountOptions {
  client: CognitoAccountClient
  userPoolId: string
}

/** Cognito's user IDs are lowercase UUIDs. Anything else could change the ListUsers filter. */
const SUB = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/**
 * Accounts in one Cognito user pool. A pool that signs people in by email gives each user a
 * username of its own, so users are found by `sub` with ListUsers, then deleted by username.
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
        if (error instanceof Error && error.name === 'UserNotFoundException') return
        throw error
      }
    },
  }
}
