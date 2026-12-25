import { SIGN_IN_MESSAGES } from '@dendrogeny/domain'
import { describe, expect, it } from 'vitest'
import { GENERIC_SIGN_IN_ERROR, LINKING_ERROR, readCallback } from './callback.ts'

/** The query string Cognito sends when the pre-sign-up trigger rejects a sign-in. */
function rejected(message: string) {
  return `?${new URLSearchParams({
    error: 'invalid_request',
    error_description: `PreSignUp failed with error ${message}. `,
  }).toString()}`
}

describe('readCallback', () => {
  it('recognises a sign-in code', () => {
    expect(readCallback('?code=abc&state=xyz')).toEqual({ kind: 'code' })
  })

  it('recognises a return with neither code nor error', () => {
    expect(readCallback('')).toEqual({ kind: 'none' })
  })

  it.each(Object.values(SIGN_IN_MESSAGES))(
    'shows the trigger message "%s" without Cognito\'s additions',
    (message) => {
      expect(readCallback(rejected(message))).toEqual({
        kind: 'error',
        message,
        linkingError: false,
      })
    },
  )

  it("recognises Cognito's linking failure", () => {
    const search = `?${new URLSearchParams({
      error: 'invalid_request',
      error_description: 'Already found an entry for username Google_123456. ',
    }).toString()}`
    expect(readCallback(search)).toEqual({
      kind: 'error',
      message: LINKING_ERROR,
      linkingError: true,
    })
  })

  it('shows a generic message instead of unknown text', () => {
    const result = readCallback(rejected('Call 555-0100 to unlock your account'))
    expect(result).toEqual({ kind: 'error', message: GENERIC_SIGN_IN_ERROR, linkingError: false })
  })

  it('shows a generic message for an error without a description', () => {
    expect(readCallback('?error=access_denied')).toEqual({
      kind: 'error',
      message: GENERIC_SIGN_IN_ERROR,
      linkingError: false,
    })
  })
})
