import type { ClaimsReader } from '../auth/middleware.ts'

/**
 * TEST ONLY. The local server and integration tests sign callers in from this header, with no
 * token at all, so anyone could act as anyone. It must never reach a Lambda bundle:
 * `scripts/bundle.ts` refuses to build one that contains it.
 */
export const TEST_USER_HEADER = 'x-test-user'

const USER_ID = /^[A-Za-z0-9_-]{1,128}$/

/** Claims like an access token's for the user named in the header, or none when it's absent. */
export const readTestSignIn: ClaimsReader = (c) => {
  const userId = c.req.header(TEST_USER_HEADER)
  if (userId === undefined || !USER_ID.test(userId)) return undefined
  return { sub: userId, token_use: 'access' }
}
