import type { AuthClient, SignedInUser } from '../auth/auth-client.ts'
import type { SessionStore } from '../shell/services.tsx'

/**
 * TEST ONLY. The end-to-end build's sign-in (ADR 0010, #82), used by `vite build --mode e2e`
 * in place of Cognito. The test names a local user in sessionStorage; pressing Sign in goes
 * to the callback as Cognito would, and API calls carry the user's name in x-test-user for
 * the local server. Anyone could act as anyone, so `scripts/check-bundle.ts` fails any
 * production build that contains this file.
 */

/** Who the test signs in as, such as local-owner. Set by the test before the page loads. */
export const E2E_USER_KEY = 'dendrogeny:e2e-user'
/** Present while signed in, as Cognito's tokens would be. */
export const E2E_SIGNED_IN_KEY = 'dendrogeny:e2e-signed-in'

const TEST_USER_HEADER = 'x-test-user'
const TEST_GROUPS_HEADER = 'x-test-groups'
/** The local server's site admin (apps/api/src/local/seed.ts), in the admins group. */
export const E2E_ADMIN = 'local-admin'

/** What config.json would give: the pages' settings, without sign-in addresses. */
export const TEST_SITE = {
  siteName: 'Test family site',
  contactEmail: 'privacy@example.com',
  creatorName: 'Robin Example',
}

function userOf(name: string): SignedInUser {
  return { email: `${name}@example.com`, accessToken: name }
}

export function createTestAuthClient(
  storage: SessionStore,
  go: (url: string) => void = (url) => {
    window.location.assign(url)
  },
): AuthClient {
  const chosen = () => storage.getItem(E2E_USER_KEY)
  return {
    getUser() {
      const name = chosen()
      const signedIn = storage.getItem(E2E_SIGNED_IN_KEY) !== null
      return Promise.resolve(name !== null && signedIn ? userOf(name) : null)
    },
    signIn() {
      go('/auth/callback?code=e2e&state=e2e')
      return Promise.resolve()
    },
    completeSignIn() {
      const name = chosen()
      if (name === null) return Promise.reject(new Error('No test user was chosen'))
      storage.setItem(E2E_SIGNED_IN_KEY, '1')
      return Promise.resolve(userOf(name))
    },
    signOut(options = {}) {
      storage.removeItem(E2E_SIGNED_IN_KEY)
      go(options.goodbye === true ? '/goodbye' : '/')
      return Promise.resolve()
    },
    addPasskeyUrl: () => '/',
  }
}

/** Moves the access token, which is the user's name here, to the local server's header. */
export function createTestFetch(fetchFn: typeof fetch = (...args) => fetch(...args)): typeof fetch {
  return (input, init) => {
    const headers = new Headers(init?.headers)
    const authorization = headers.get('authorization')
    if (authorization?.startsWith('Bearer ') !== true) return fetchFn(input, init)
    headers.delete('authorization')
    const user = authorization.slice('Bearer '.length)
    headers.set(TEST_USER_HEADER, user)
    if (user === E2E_ADMIN) headers.set(TEST_GROUPS_HEADER, 'admins')
    return fetchFn(input, { ...init, headers })
  }
}
