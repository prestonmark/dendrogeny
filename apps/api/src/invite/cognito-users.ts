import {
  AdminCreateUserCommand,
  AdminGetUserCommand,
  ListUserPoolsCommand,
  type AdminCreateUserCommandOutput,
  type AdminGetUserCommandOutput,
  type AttributeType,
  type ListUserPoolsCommandOutput,
} from '@aws-sdk/client-cognito-identity-provider'
import type { UserAccount, UserAccounts } from './invite.ts'

/** The subset of CognitoIdentityProviderClient used here, so tests can fake it. */
export interface CognitoAdminClient {
  send(command: ListUserPoolsCommand): Promise<ListUserPoolsCommandOutput>
  send(command: AdminGetUserCommand): Promise<AdminGetUserCommandOutput>
  send(command: AdminCreateUserCommand): Promise<AdminCreateUserCommandOutput>
}

function toAccount(attributes: AttributeType[] | undefined, status: string | undefined) {
  const userId = attributes?.find((attribute) => attribute.Name === 'sub')?.Value
  if (!userId) throw new Error('Cognito returned a user without a sub')
  return { userId, status: status ?? 'UNKNOWN' } satisfies UserAccount
}

/** The ID of the one user pool with this name, paging through the account's pools. */
export async function findUserPoolId(
  client: { send(command: ListUserPoolsCommand): Promise<ListUserPoolsCommandOutput> },
  name: string,
): Promise<string> {
  const ids: string[] = []
  let nextToken: string | undefined
  do {
    const page = await client.send(
      new ListUserPoolsCommand({ MaxResults: 60, ...(nextToken && { NextToken: nextToken }) }),
    )
    for (const pool of page.UserPools ?? []) {
      if (pool.Name === name && pool.Id) ids.push(pool.Id)
    }
    nextToken = page.NextToken
  } while (nextToken)

  const [id, ...others] = ids
  if (id === undefined) throw new Error(`No user pool is named ${name}`)
  if (others.length > 0) throw new Error(`More than one user pool is named ${name}`)
  return id
}

export function createCognitoUserAccounts(client: CognitoAdminClient): UserAccounts {
  return {
    findUserPoolId: (name) => findUserPoolId(client, name),

    async findUser(poolId, email) {
      try {
        // The pool signs people in by email, so the email works as the username here.
        const user = await client.send(
          new AdminGetUserCommand({ UserPoolId: poolId, Username: email }),
        )
        return toAccount(user.UserAttributes, user.UserStatus)
      } catch (error) {
        if (error instanceof Error && error.name === 'UserNotFoundException') return undefined
        throw error
      }
    },

    async createUser(poolId, email) {
      // No TemporaryPassword: sign-in is passwordless (email code, passkey or Google), and a
      // user created like this is CONFIRMED straight away (found while building #9).
      const result = await client.send(
        new AdminCreateUserCommand({
          UserPoolId: poolId,
          Username: email,
          UserAttributes: [
            { Name: 'email', Value: email },
            { Name: 'email_verified', Value: 'true' },
          ],
          MessageAction: 'SUPPRESS',
        }),
      )
      return toAccount(result.User?.Attributes, result.User?.UserStatus)
    },
  }
}
