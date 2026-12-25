// The pre-sign-up trigger's user directory, backed by the Cognito user pool.
import {
  AdminLinkProviderForUserCommand,
  ListUsersCommand,
  type ListUsersCommandOutput,
} from '@aws-sdk/client-cognito-identity-provider'
import type { UserDirectory } from './pre-sign-up.ts'

/** The part of CognitoIdentityProviderClient used here, so tests can pass a fake. */
export interface CognitoClient {
  send(command: ListUsersCommand | AdminLinkProviderForUserCommand): Promise<unknown>
}

/** Characters that would end or escape the quoted value in a ListUsers filter. */
const UNSAFE_IN_FILTER = /["\\]/

export function createCognitoDirectory(client: CognitoClient): UserDirectory {
  return {
    async findInvitedUserByEmail(userPoolId, email) {
      if (UNSAFE_IN_FILTER.test(email)) return undefined

      const output = (await client.send(
        new ListUsersCommand({ UserPoolId: userPoolId, Filter: `email = "${email}"`, Limit: 10 }),
      )) as ListUsersCommandOutput

      // Skip users created by an earlier Google sign-in; only invited users count.
      const user = output.Users?.find((candidate) => candidate.UserStatus !== 'EXTERNAL_PROVIDER')
      if (!user?.Username) return undefined
      return { username: user.Username, email, enabled: user.Enabled !== false }
    },

    async linkGoogleIdentity(userPoolId, username, googleSub) {
      await client.send(
        new AdminLinkProviderForUserCommand({
          UserPoolId: userPoolId,
          DestinationUser: { ProviderName: 'Cognito', ProviderAttributeValue: username },
          SourceUser: {
            ProviderName: 'Google',
            ProviderAttributeName: 'Cognito_Subject',
            ProviderAttributeValue: googleSub,
          },
        }),
      )
    },
  }
}
