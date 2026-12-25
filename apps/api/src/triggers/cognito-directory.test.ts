import {
  AdminLinkProviderForUserCommand,
  ListUsersCommand,
  type ListUsersCommandOutput,
} from '@aws-sdk/client-cognito-identity-provider'
import { describe, expect, it, vi } from 'vitest'
import { createCognitoDirectory, type CognitoClient } from './cognito-directory.ts'

const POOL_ID = 'us-east-2_TestPool'
const EMAIL = 'ada.example@example.com'

/** A fake Cognito client: records each command and answers with the given response. */
function fakeClient(response: Partial<ListUsersCommandOutput> = {}) {
  return { send: vi.fn<CognitoClient['send']>(() => Promise.resolve(response)) }
}

describe('Cognito user directory', () => {
  describe('findInvitedUserByEmail', () => {
    it('searches the pool by exact email address', async () => {
      const client = fakeClient({ Users: [] })
      await createCognitoDirectory(client).findInvitedUserByEmail(POOL_ID, EMAIL)

      const command = client.send.mock.calls[0]?.[0]
      expect(command).toBeInstanceOf(ListUsersCommand)
      expect((command as ListUsersCommand).input).toEqual({
        UserPoolId: POOL_ID,
        Filter: `email = "${EMAIL}"`,
        Limit: 10,
      })
    })

    it('returns the user an administrator created, skipping Google-only users', async () => {
      const client = fakeClient({
        Users: [
          { Username: 'Google_1234', UserStatus: 'EXTERNAL_PROVIDER' },
          {
            Username: 'user-1234',
            UserStatus: 'CONFIRMED',
            Enabled: true,
            Attributes: [{ Name: 'email', Value: EMAIL }],
          },
        ],
      })
      await expect(
        createCognitoDirectory(client).findInvitedUserByEmail(POOL_ID, EMAIL),
      ).resolves.toEqual({ username: 'user-1234', email: EMAIL, enabled: true })
    })

    it('reports a disabled user as not enabled', async () => {
      const client = fakeClient({
        Users: [{ Username: 'user-1234', UserStatus: 'CONFIRMED', Enabled: false }],
      })
      await expect(
        createCognitoDirectory(client).findInvitedUserByEmail(POOL_ID, EMAIL),
      ).resolves.toEqual({ username: 'user-1234', email: EMAIL, enabled: false })
    })

    it('returns nothing when no invited user has that email', async () => {
      const client = fakeClient({
        Users: [{ Username: 'Google_1234', UserStatus: 'EXTERNAL_PROVIDER' }],
      })
      await expect(
        createCognitoDirectory(client).findInvitedUserByEmail(POOL_ID, EMAIL),
      ).resolves.toBeUndefined()
    })

    it.each(['ada"@example.com', 'ada\\@example.com'])(
      'refuses an address that could change the search filter: %s',
      async (email) => {
        const client = fakeClient({ Users: [] })
        await expect(
          createCognitoDirectory(client).findInvitedUserByEmail(POOL_ID, email),
        ).resolves.toBeUndefined()
        expect(client.send).not.toHaveBeenCalled()
      },
    )
  })

  describe('linkGoogleIdentity', () => {
    it('links the Google subject to the invited user', async () => {
      const client = fakeClient()
      await createCognitoDirectory(client).linkGoogleIdentity(POOL_ID, 'user-1234', '1098765')

      const command = client.send.mock.calls[0]?.[0]
      expect(command).toBeInstanceOf(AdminLinkProviderForUserCommand)
      expect((command as AdminLinkProviderForUserCommand).input).toEqual({
        UserPoolId: POOL_ID,
        DestinationUser: { ProviderName: 'Cognito', ProviderAttributeValue: 'user-1234' },
        SourceUser: {
          ProviderName: 'Google',
          ProviderAttributeName: 'Cognito_Subject',
          ProviderAttributeValue: '1098765',
        },
      })
    })
  })
})
