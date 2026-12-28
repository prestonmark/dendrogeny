import type { ClaimsReader } from '../auth/middleware.ts'

/**
 * TEST ONLY. The local server and integration tests sign callers in from this header, with no
 * token at all, so anyone could act as anyone. It must never reach a Lambda bundle:
 * `scripts/bundle.ts` refuses to build one that contains it.
 */
export const TEST_USER_HEADER = 'x-test-user'
/** TEST ONLY. The caller's Cognito groups, comma-separated, such as `admins` (#122). */
export const TEST_GROUPS_HEADER = 'x-test-groups'

const USER_ID = /^[A-Za-z0-9_-]{1,128}$/
const GROUPS = /^[A-Za-z0-9_-]{1,64}(,[A-Za-z0-9_-]{1,64})*$/

/**
 * Claims like an access token's for the user named in the header, with the groups named in the
 * groups header, or none when there's no user.
 */
export const readTestSignIn: ClaimsReader = (c) => {
  const userId = c.req.header(TEST_USER_HEADER)
  if (userId === undefined || !USER_ID.test(userId)) return undefined
  const groups = c.req.header(TEST_GROUPS_HEADER)
  return {
    sub: userId,
    token_use: 'access',
    // A list, as a token's own claims hold it.
    ...(groups !== undefined && GROUPS.test(groups) && { 'cognito:groups': groups.split(',') }),
  }
}
