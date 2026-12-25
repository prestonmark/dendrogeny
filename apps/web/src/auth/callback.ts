import { SIGN_IN_MESSAGES } from '@dendrogeny/domain'

export const GENERIC_SIGN_IN_ERROR = "Sign-in didn't work. Please try again."
export const LINKING_ERROR =
  'Your Google account is now connected to your invitation. Please sign in again.'

/** What Cognito sent back to /auth/callback. */
export type CallbackResult =
  { kind: 'code' } | { kind: 'error'; message: string; linkingError: boolean } | { kind: 'none' }

/** Cognito's known failure on the first Google sign-in after the account is linked. */
const LINKING_FAILURE = /already found an entry for username/i
const PRE_SIGN_UP_PREFIX = /^PreSignUp failed with error /i
const KNOWN_MESSAGES: readonly string[] = Object.values(SIGN_IN_MESSAGES)

/**
 * Reads the callback's query string. A rejected Google sign-in comes back as
 * `error_description=PreSignUp failed with error <message>. ` (Cognito adds its own full
 * stop). Only messages the sign-in trigger can send are shown; any other text gets a generic
 * message, so a crafted link can't put its own words on the page.
 */
export function readCallback(search: string): CallbackResult {
  const params = new URLSearchParams(search)
  const error = params.get('error')
  if (error !== null) {
    const description = params.get('error_description') ?? ''
    if (LINKING_FAILURE.test(description)) {
      return { kind: 'error', message: LINKING_ERROR, linkingError: true }
    }
    const message = description.replace(PRE_SIGN_UP_PREFIX, '').trim().replace(/\.+$/, '.')
    return {
      kind: 'error',
      message: KNOWN_MESSAGES.includes(message) ? message : GENERIC_SIGN_IN_ERROR,
      linkingError: false,
    }
  }
  return params.has('code') ? { kind: 'code' } : { kind: 'none' }
}
