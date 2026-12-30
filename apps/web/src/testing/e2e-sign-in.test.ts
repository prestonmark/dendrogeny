import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createTestAuthClient,
  createTestFetch,
  E2E_SIGNED_IN_KEY,
  E2E_USER_KEY,
  TEST_SITE,
} from './e2e-sign-in.ts'

// The end-to-end build's sign-in (ADR 0010): instead of Cognito, the test names a local user
// in sessionStorage, and API calls carry that name in x-test-user for the local server.
// `scripts/check-bundle.ts` keeps this file out of the production build.

function setUp() {
  const go = vi.fn<(url: string) => void>()
  return { go, auth: createTestAuthClient(window.sessionStorage, go) }
}

beforeEach(() => {
  window.sessionStorage.clear()
})

describe('the test sign-in', () => {
  it('is signed out until the test chooses a user and signs in', async () => {
    const { auth } = setUp()
    expect(await auth.getUser()).toBeNull()
    window.sessionStorage.setItem(E2E_USER_KEY, 'local-owner')
    expect(await auth.getUser()).toBeNull()
  })

  it('goes to the callback with a code, as Cognito does after signing in', async () => {
    const { auth, go } = setUp()
    window.sessionStorage.setItem(E2E_USER_KEY, 'local-owner')
    await auth.signIn()
    expect(go).toHaveBeenCalledWith('/auth/callback?code=e2e&state=e2e')
  })

  it('finishes signing in as the chosen user, who stays signed in for the tab', async () => {
    const { auth } = setUp()
    window.sessionStorage.setItem(E2E_USER_KEY, 'local-viewer')
    const user = await auth.completeSignIn('http://127.0.0.1:4174/auth/callback?code=e2e')
    expect(user).toEqual({ email: 'local-viewer@example.com', accessToken: 'local-viewer' })
    expect(await auth.getUser()).toEqual(user)
    expect(window.sessionStorage.getItem(E2E_SIGNED_IN_KEY)).not.toBeNull()
  })

  it('fails to sign in when the test chose no user, as a refused sign-in does', async () => {
    const { auth } = setUp()
    await expect(auth.completeSignIn('http://127.0.0.1:4174/auth/callback')).rejects.toThrow()
    expect(await auth.getUser()).toBeNull()
  })

  it('signs out to the home page, keeping the chosen user for the next sign-in', async () => {
    const { auth, go } = setUp()
    window.sessionStorage.setItem(E2E_USER_KEY, 'local-owner')
    await auth.completeSignIn('http://127.0.0.1:4174/auth/callback?code=e2e')
    await auth.signOut()
    expect(await auth.getUser()).toBeNull()
    expect(go).toHaveBeenLastCalledWith('/')
    expect(window.sessionStorage.getItem(E2E_USER_KEY)).toBe('local-owner')
  })

  it('signs out to the goodbye page once the account has been deleted (#121)', async () => {
    const { auth, go } = setUp()
    window.sessionStorage.setItem(E2E_USER_KEY, 'local-viewer')
    await auth.completeSignIn('http://127.0.0.1:4174/auth/callback?code=e2e')
    await auth.signOut({ goodbye: true })
    expect(await auth.getUser()).toBeNull()
    expect(go).toHaveBeenLastCalledWith('/goodbye')
  })

  it('has a passkey link that stays on the site', () => {
    const { auth } = setUp()
    expect(auth.addPasskeyUrl().startsWith('/')).toBe(true)
  })
})

describe('the test fetch', () => {
  it('sends the user in x-test-user instead of the Authorization header', async () => {
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}')))
    await createTestFetch(fetchFn)('/api/me', {
      headers: { Authorization: 'Bearer local-owner', 'If-None-Match': 'W/"3"' },
    })
    const [path, init] = fetchFn.mock.calls[0] ?? []
    expect(path).toBe('/api/me')
    const headers = new Headers(init?.headers)
    expect(headers.get('x-test-user')).toBe('local-owner')
    expect(headers.has('authorization')).toBe(false)
    expect(headers.get('if-none-match')).toBe('W/"3"')
  })

  it('signs in the local admin as one of the admins group (#122)', async () => {
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}')))
    await createTestFetch(fetchFn)('/api/me', { headers: { Authorization: 'Bearer local-admin' } })
    const headers = new Headers(fetchFn.mock.calls[0]?.[1]?.headers)
    expect(headers.get('x-test-user')).toBe('local-admin')
    expect(headers.get('x-test-groups')).toBe('admins')
  })

  it('signs in everyone else with no groups', async () => {
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}')))
    await createTestFetch(fetchFn)('/api/me', { headers: { Authorization: 'Bearer local-owner' } })
    expect(new Headers(fetchFn.mock.calls[0]?.[1]?.headers).has('x-test-groups')).toBe(false)
  })

  it('leaves a request without a token alone, such as an upload', async () => {
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: 204 })))
    const body = new FormData()
    await createTestFetch(fetchFn)('/local-transfers/', { method: 'POST', body })
    const [, init] = fetchFn.mock.calls[0] ?? []
    expect(init?.method).toBe('POST')
    expect(init?.body).toBe(body)
    expect(new Headers(init?.headers).has('x-test-user')).toBe(false)
  })
})

describe('the test site', () => {
  it('has the settings the pages show, and no sign-in addresses', () => {
    expect(TEST_SITE).toEqual({
      siteName: expect.any(String) as unknown,
      contactEmail: expect.stringMatching(/@example\.com$/) as unknown,
      creatorName: 'Robin Example',
    })
  })
})
