// Cognito pre-sign-up trigger (ADR 0003). Only people an administrator invited can sign in.
// A Google sign-in is linked to the invited user with the same email, so a relative who uses
// both Google and emailed codes has one identity. Logs record only the outcome: never
// emails, names or Google IDs.

/** The parts of Cognito's pre-sign-up event this trigger reads. */
export interface PreSignUpEvent {
  version: string
  region: string
  userPoolId: string
  userName: string
  triggerSource: string
  request: { userAttributes: Record<string, string | undefined> }
  response: { autoConfirmUser: boolean; autoVerifyEmail: boolean; autoVerifyPhone: boolean }
}

/** A user an administrator created, found by email. */
export interface ExistingUser {
  username: string
  email: string
  enabled: boolean
}

export interface UserDirectory {
  /** The administrator-created user with this (lowercase) email, if any. */
  findInvitedUserByEmail(userPoolId: string, email: string): Promise<ExistingUser | undefined>
  /** Links a Google account to an existing user, so both sign in as that user. */
  linkGoogleIdentity(userPoolId: string, username: string, googleSub: string): Promise<void>
}

export type Outcome =
  | 'allowed-admin-create'
  | 'linked'
  | 'rejected-uninvited'
  | 'rejected-unverified'
  | 'rejected-disabled'
  | 'rejected-provider'
  | 'rejected-sign-up'
  | 'error'

export interface LogEntry {
  outcome: Outcome
  errorType?: string
}

interface Dependencies {
  directory: UserDirectory
  log: (entry: LogEntry) => void
}

// Cognito shows these on its sign-in page, so they're written for the person signing in.
const UNINVITED = "This email address hasn't been invited."
const UNVERIFIED = "Google hasn't verified this email address."
const DISABLED = 'This account has been turned off. Ask the person who invited you.'
const INVITATION_ONLY = 'Sign-up is by invitation only.'
const UNAVAILABLE = "Sign-in isn't available right now. Please try again later."

/** Cognito names Google users Google_<subject>; the prefix's case isn't guaranteed. */
const GOOGLE_USER_NAME = /^google_(.+)$/i

/** A refusal whose message is safe to show the person signing in. */
class Rejection extends Error {
  readonly outcome: Outcome

  constructor(outcome: Outcome, message: string) {
    super(message)
    this.name = 'Rejection'
    this.outcome = outcome
  }
}

export function createPreSignUpHandler({ directory, log }: Dependencies) {
  return async function handler(event: PreSignUpEvent): Promise<PreSignUpEvent> {
    try {
      log({ outcome: await decide(event, directory) })
      return event
    } catch (error) {
      if (error instanceof Rejection) {
        log({ outcome: error.outcome })
        throw error
      }
      // Cognito errors can quote the email address, so only their type is logged or shown.
      log({ outcome: 'error', errorType: error instanceof Error ? error.name : 'Unknown' })
      // eslint-disable-next-line preserve-caught-error -- the cause can quote the email address, and Lambda logs thrown errors
      throw new Error(UNAVAILABLE)
    }
  }
}

async function decide(event: PreSignUpEvent, directory: UserDirectory): Promise<Outcome> {
  switch (event.triggerSource) {
    case 'PreSignUp_AdminCreateUser':
      return 'allowed-admin-create'
    case 'PreSignUp_ExternalProvider':
      return linkGoogleUser(event, directory)
    default:
      throw new Rejection('rejected-sign-up', INVITATION_ONLY)
  }
}

async function linkGoogleUser(event: PreSignUpEvent, directory: UserDirectory): Promise<Outcome> {
  const googleSub = GOOGLE_USER_NAME.exec(event.userName)?.[1]
  if (!googleSub) throw new Rejection('rejected-provider', INVITATION_ONLY)

  const { email_verified: emailVerified, email: rawEmail } = event.request.userAttributes
  if (emailVerified !== 'true') throw new Rejection('rejected-unverified', UNVERIFIED)

  // The invite script saves emails in lowercase; Google may not send them that way.
  const email = rawEmail?.trim().toLowerCase()
  if (!email) throw new Rejection('rejected-uninvited', UNINVITED)

  const user = await directory.findInvitedUserByEmail(event.userPoolId, email)
  if (!user) throw new Rejection('rejected-uninvited', UNINVITED)
  if (!user.enabled) throw new Rejection('rejected-disabled', DISABLED)

  // Cognito then fails this first sign-in with "Already found an entry for username";
  // the web app starts sign-in again once, and the linked account works from then on.
  await directory.linkGoogleIdentity(event.userPoolId, user.username, googleSub)
  return 'linked'
}
