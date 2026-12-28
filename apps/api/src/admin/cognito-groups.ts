import {
  AdminAddUserToGroupCommand,
  AdminGetUserCommand,
  AdminListGroupsForUserCommand,
  AdminRemoveUserFromGroupCommand,
  type AdminAddUserToGroupCommandOutput,
  type AdminGetUserCommandOutput,
  type AdminListGroupsForUserCommandOutput,
  type AdminRemoveUserFromGroupCommandOutput,
  type ListUserPoolsCommand,
  type ListUserPoolsCommandOutput,
} from '@aws-sdk/client-cognito-identity-provider'
import { findUserPoolId } from '../invite/cognito-users.ts'
import type { AdminGroups } from './grant.ts'

/** The subset of CognitoIdentityProviderClient `pnpm admin` uses, so tests can fake it. */
export interface CognitoGroupsClient {
  send(command: ListUserPoolsCommand): Promise<ListUserPoolsCommandOutput>
  send(command: AdminGetUserCommand): Promise<AdminGetUserCommandOutput>
  send(command: AdminListGroupsForUserCommand): Promise<AdminListGroupsForUserCommandOutput>
  // One signature for both: their inputs have the same shape, so TypeScript can't tell them apart.
  send(
    command: AdminAddUserToGroupCommand | AdminRemoveUserFromGroupCommand,
  ): Promise<AdminAddUserToGroupCommandOutput | AdminRemoveUserFromGroupCommandOutput>
}

/**
 * The admins group through Cognito, with the credentials of the person running the script:
 * the API's own role can't change groups (ADR 0012).
 */
export function createCognitoAdminGroups(client: CognitoGroupsClient): AdminGroups {
  return {
    findUserPoolId: (name) => findUserPoolId(client, name),

    async findUser(poolId, email) {
      try {
        // The pool signs people in by email, so the email works as the username here.
        const user = await client.send(
          new AdminGetUserCommand({ UserPoolId: poolId, Username: email }),
        )
        const userId = user.UserAttributes?.find((attribute) => attribute.Name === 'sub')?.Value
        if (!userId || !user.Username) throw new Error('Cognito returned a user without a sub')
        return { userId, username: user.Username }
      } catch (error) {
        if (error instanceof Error && error.name === 'UserNotFoundException') return undefined
        throw error
      }
    },

    async groupsOf(poolId, username) {
      const groups: string[] = []
      let nextToken: string | undefined
      do {
        const page = await client.send(
          new AdminListGroupsForUserCommand({
            UserPoolId: poolId,
            Username: username,
            ...(nextToken && { NextToken: nextToken }),
          }),
        )
        for (const group of page.Groups ?? []) {
          if (group.GroupName) groups.push(group.GroupName)
        }
        nextToken = page.NextToken
      } while (nextToken)
      return groups
    },

    async addToGroup(poolId, username, group) {
      await client.send(
        new AdminAddUserToGroupCommand({
          UserPoolId: poolId,
          Username: username,
          GroupName: group,
        }),
      )
    },

    async removeFromGroup(poolId, username, group) {
      await client.send(
        new AdminRemoveUserFromGroupCommand({
          UserPoolId: poolId,
          Username: username,
          GroupName: group,
        }),
      )
    },
  }
}
