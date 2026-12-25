import { describe, expect, it, vi } from 'vitest'
import {
  createPreSignUpHandler,
  type ExistingUser,
  type PreSignUpEvent,
  type UserDirectory,
} from './pre-sign-up.ts'

// All data here is made up. The email and name are checked against the logs below.
const POOL_ID = 'us-east-2_TestPool'
const INVITED_EMAIL = 'ada.example@example.com'
const NAME = 'Ada Example'
const GOOGLE_SUB = '109876543210987654321'

const UNINVITED_MESSAGE = "This email address hasn't been invited."
const UNVERIFIED_MESSAGE = "Google hasn't verified this email address."
const INVITATION_ONLY_MESSAGE = 'Sign-up is by invitation only.'
const UNAVAILABLE_MESSAGE = "Sign-in isn't available right now. Please try again later."
const DISABLED_MESSAGE = 'This account has been turned off. Ask the person who invited you.'

function googleEvent(attributes: Record<string, string> = {}, userName = `Google_${GOOGLE_SUB}`) {
  return event('PreSignUp_ExternalProvider', userName, {
    email: INVITED_EMAIL,
    email_verified: 'true',
    name: NAME,
    ...attributes,
  })
}

function event(
  triggerSource: string,
  userName: string,
  userAttributes: Record<string, string>,
): PreSignUpEvent {
  return {
    version: '1',
    region: 'us-east-2',
    userPoolId: POOL_ID,
    userName,
    triggerSource,
    request: { userAttributes },
    response: { autoConfirmUser: false, autoVerifyEmail: false, autoVerifyPhone: false },
  }
}

/** A fake directory holding the users an administrator invited. */
function fakeDirectory(
  invited: ExistingUser[] = [{ username: 'user-1234', email: INVITED_EMAIL, enabled: true }],
) {
  const directory = {
    findInvitedUserByEmail: vi.fn<UserDirectory['findInvitedUserByEmail']>((_poolId, email) =>
      Promise.resolve(invited.find((user) => user.email === email)),
    ),
    linkGoogleIdentity: vi.fn<UserDirectory['linkGoogleIdentity']>(() => Promise.resolve()),
  } satisfies UserDirectory
  return directory
}

function setup(directory: UserDirectory = fakeDirectory()) {
  const logs: unknown[] = []
  const handler = createPreSignUpHandler({ directory, log: (entry) => logs.push(entry) })
  return { handler, logs }
}

describe('pre-sign-up trigger', () => {
  describe('users created by an administrator', () => {
    it('lets them through unchanged, without looking anything up', async () => {
      const directory = fakeDirectory()
      const { handler, logs } = setup(directory)
      const input = event('PreSignUp_AdminCreateUser', 'user-1234', { email: INVITED_EMAIL })

      await expect(handler(input)).resolves.toEqual(input)
      expect(directory.findInvitedUserByEmail).not.toHaveBeenCalled()
      expect(logs).toEqual([{ outcome: 'allowed-admin-create' }])
    })
  })

  describe('Google sign-ins', () => {
    it('links an invited user to their Google identity', async () => {
      const directory = fakeDirectory()
      const { handler, logs } = setup(directory)
      const input = googleEvent()

      await expect(handler(input)).resolves.toEqual(input)
      expect(directory.findInvitedUserByEmail).toHaveBeenCalledWith(POOL_ID, INVITED_EMAIL)
      expect(directory.linkGoogleIdentity).toHaveBeenCalledWith(POOL_ID, 'user-1234', GOOGLE_SUB)
      expect(logs).toEqual([{ outcome: 'linked' }])
    })

    it('matches the invitation whatever the case of the Google email', async () => {
      const directory = fakeDirectory()
      const { handler } = setup(directory)

      await handler(googleEvent({ email: 'Ada.Example@EXAMPLE.com' }))
      expect(directory.findInvitedUserByEmail).toHaveBeenCalledWith(POOL_ID, INVITED_EMAIL)
      expect(directory.linkGoogleIdentity).toHaveBeenCalledOnce()
    })

    it('accepts the provider prefix in any case', async () => {
      const directory = fakeDirectory()
      const { handler } = setup(directory)

      await handler(googleEvent({}, `google_${GOOGLE_SUB}`))
      expect(directory.linkGoogleIdentity).toHaveBeenCalledWith(POOL_ID, 'user-1234', GOOGLE_SUB)
    })

    it('rejects an email address that was not invited', async () => {
      const directory = fakeDirectory([])
      const { handler, logs } = setup(directory)

      await expect(handler(googleEvent())).rejects.toThrow(UNINVITED_MESSAGE)
      expect(directory.linkGoogleIdentity).not.toHaveBeenCalled()
      expect(logs).toEqual([{ outcome: 'rejected-uninvited' }])
    })

    it('rejects an invited user who has since been disabled, without linking', async () => {
      const directory = fakeDirectory([
        { username: 'user-1234', email: INVITED_EMAIL, enabled: false },
      ])
      const { handler, logs } = setup(directory)

      await expect(handler(googleEvent())).rejects.toThrow(DISABLED_MESSAGE)
      expect(directory.linkGoogleIdentity).not.toHaveBeenCalled()
      expect(logs).toEqual([{ outcome: 'rejected-disabled' }])
    })

    it.each([
      ['false', { email_verified: 'false' }],
      ['missing', { email_verified: '' }],
    ])('rejects a Google email whose verification is %s', async (_label, attributes) => {
      const directory = fakeDirectory()
      const { handler, logs } = setup(directory)

      await expect(handler(googleEvent(attributes))).rejects.toThrow(UNVERIFIED_MESSAGE)
      expect(directory.findInvitedUserByEmail).not.toHaveBeenCalled()
      expect(logs).toEqual([{ outcome: 'rejected-unverified' }])
    })

    it('rejects a Google sign-in without an email address', async () => {
      const directory = fakeDirectory()
      const { handler, logs } = setup(directory)

      await expect(handler(googleEvent({ email: '' }))).rejects.toThrow(UNINVITED_MESSAGE)
      expect(directory.findInvitedUserByEmail).not.toHaveBeenCalled()
      expect(logs).toEqual([{ outcome: 'rejected-uninvited' }])
    })

    it('rejects other external providers', async () => {
      const directory = fakeDirectory()
      const { handler, logs } = setup(directory)

      await expect(handler(googleEvent({}, 'Facebook_12345'))).rejects.toThrow(
        INVITATION_ONLY_MESSAGE,
      )
      expect(directory.findInvitedUserByEmail).not.toHaveBeenCalled()
      expect(logs).toEqual([{ outcome: 'rejected-provider' }])
    })
  })

  describe('any other sign-up', () => {
    it.each(['PreSignUp_SignUp', 'PreSignUp_Something_New'])('rejects %s', async (source) => {
      const directory = fakeDirectory()
      const { handler, logs } = setup(directory)

      await expect(handler(event(source, 'someone', { email: INVITED_EMAIL }))).rejects.toThrow(
        INVITATION_ONLY_MESSAGE,
      )
      expect(directory.findInvitedUserByEmail).not.toHaveBeenCalled()
      expect(logs).toEqual([{ outcome: 'rejected-sign-up' }])
    })
  })

  describe('Cognito errors', () => {
    it.each([
      ['looking up the user', 'findInvitedUserByEmail'],
      ['linking the identity', 'linkGoogleIdentity'],
    ] as const)('hides the details of a failure while %s', async (_label, method) => {
      const directory = fakeDirectory()
      const failure = Object.assign(new Error(`Throttled while handling ${INVITED_EMAIL}`), {
        name: 'TooManyRequestsException',
      })
      directory[method].mockRejectedValueOnce(failure)
      const { handler, logs } = setup(directory)

      const result = handler(googleEvent())
      await expect(result).rejects.toThrow(UNAVAILABLE_MESSAGE)
      await expect(result).rejects.not.toThrow(INVITED_EMAIL)
      expect(logs).toEqual([{ outcome: 'error', errorType: 'TooManyRequestsException' }])
    })
  })

  it('never logs the email address, name or Google ID', async () => {
    const scenarios: [UserDirectory, PreSignUpEvent][] = [
      [fakeDirectory(), googleEvent()],
      [fakeDirectory([]), googleEvent()],
      [fakeDirectory(), googleEvent({ email_verified: 'false' })],
      [fakeDirectory(), event('PreSignUp_SignUp', INVITED_EMAIL, { email: INVITED_EMAIL })],
      [fakeDirectory(), event('PreSignUp_AdminCreateUser', 'user-1234', { email: INVITED_EMAIL })],
    ]
    for (const [directory, input] of scenarios) {
      const { handler, logs } = setup(directory)
      await handler(input).catch(() => undefined)
      const logged = JSON.stringify(logs)
      for (const secret of [INVITED_EMAIL, NAME, GOOGLE_SUB]) {
        expect(logged).not.toContain(secret)
      }
    }
  })
})
