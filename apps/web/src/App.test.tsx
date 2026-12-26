import type { Me } from '@dendrogeny/domain'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type Api } from './api.ts'
import { App, LINKING_RETRY_KEY } from './App.tsx'
import type { AuthClient, SignedInUser } from './auth/auth-client.ts'
import { fakeApi as fakeTreeApi, inTurn } from './testing/fake-api.ts'

afterEach(cleanup)

const SITE = 'Example Family Tree'
const CONTACT = 'privacy@example.com'
const USER: SignedInUser = { email: 'person@example.com', accessToken: 'access-token-1' }
const PASSKEY_URL = 'https://auth.example.com/passkeys/add?client_id=c&redirect_uri=r'
const ME: Me = {
  userId: 'user-1',
  trees: [
    { treeId: 'tree-a', name: 'Ash Family', role: 'owner' },
    { treeId: 'tree-b', name: 'Birch Family', role: 'viewer' },
  ],
}

function fakeAuth(user: SignedInUser | null = null) {
  return {
    getUser: vi.fn<AuthClient['getUser']>(() => Promise.resolve(user)),
    signIn: vi.fn<AuthClient['signIn']>(() => Promise.resolve()),
    completeSignIn: vi.fn<AuthClient['completeSignIn']>(() => Promise.resolve(USER)),
    signOut: vi.fn<AuthClient['signOut']>(() => Promise.resolve()),
    addPasskeyUrl: vi.fn<AuthClient['addPasskeyUrl']>(() => PASSKEY_URL),
  }
}

function fakeApi(...results: (Me | Error)[]) {
  return fakeTreeApi({ fetchMe: vi.fn<Api['fetchMe']>(inTurn(...results)) })
}

function memoryStore(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial))
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
    values,
  }
}

function renderApp({
  path = '/',
  auth = fakeAuth(),
  api = fakeApi(ME),
  retryStore = memoryStore(),
  strict = false,
}: {
  path?: string
  auth?: ReturnType<typeof fakeAuth>
  api?: ReturnType<typeof fakeApi>
  retryStore?: ReturnType<typeof memoryStore>
  strict?: boolean
} = {}) {
  const replaceUrl = vi.fn<(path: string) => void>()
  const app = (
    <App
      siteName={SITE}
      contactEmail={CONTACT}
      auth={auth}
      api={api}
      url={new URL(path, 'https://site.example.com')}
      replaceUrl={replaceUrl}
      retryStore={retryStore}
    />
  )
  render(strict ? <StrictMode>{app}</StrictMode> : app)
  return { auth, api, replaceUrl, retryStore }
}

/** The query string Cognito sends back when the pre-sign-up trigger rejects a sign-in. */
function callbackError(description: string) {
  return `/auth/callback?${new URLSearchParams({
    error: 'invalid_request',
    error_description: description,
  }).toString()}`
}

describe('signed out', () => {
  it('shows a welcome and a sign-in button that starts sign-in', async () => {
    const { auth } = renderApp()
    expect(screen.getByRole('heading', { level: 1, name: SITE })).toBeDefined()
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in' }))
    expect(screen.getByText(/Only invited people can sign in/)).toBeDefined()
    expect(auth.signIn).toHaveBeenCalledTimes(1)
  })

  it('links to the privacy policy', async () => {
    renderApp()
    await screen.findByRole('button', { name: 'Sign in' })
    expect(screen.getByRole('link', { name: 'Privacy' }).getAttribute('href')).toBe('/privacy')
  })
})

describe('the privacy policy', () => {
  it('shows the site name and contact address without signing in or calling the API', () => {
    const { auth, api } = renderApp({ path: '/privacy' })
    expect(screen.getByRole('heading', { level: 1, name: 'Privacy' })).toBeDefined()
    expect(screen.getByText(/Last updated \d{1,2} \w+ \d{4}/)).toBeDefined()
    expect(screen.getByText(new RegExp(`^${SITE} is a private family tree`))).toBeDefined()
    expect(screen.getByRole('link', { name: CONTACT }).getAttribute('href')).toBe(
      `mailto:${CONTACT}`,
    )
    expect(auth.getUser).not.toHaveBeenCalled()
    expect(auth.completeSignIn).not.toHaveBeenCalled()
    expect(api.fetchMe).not.toHaveBeenCalled()
  })

  it('covers what the Google consent screen and the issue require', () => {
    renderApp({ path: '/privacy' })
    for (const heading of [
      'What we keep',
      'Signing in with Google',
      'Who can see it',
      "Where it's kept",
      'Changing or removing details',
    ]) {
      expect(screen.getByRole('heading', { level: 2, name: heading })).toBeDefined()
    }
    expect(screen.getByText(/no ads, no analytics and no tracking cookies/)).toBeDefined()
  })

  it('links back to the home page', () => {
    renderApp({ path: '/privacy' })
    expect(screen.getByRole('link', { name: `Back to ${SITE}` }).getAttribute('href')).toBe('/')
  })
})

describe('signed in', () => {
  it('greets the user and lists their trees and roles', async () => {
    const { api } = renderApp({ auth: fakeAuth(USER) })
    expect(await screen.findByRole('heading', { name: 'Hello, person@example.com' })).toBeDefined()
    const items = await screen.findAllByRole('listitem')
    expect(items.map((item) => item.textContent)).toEqual([
      'Ash FamilyOwnerManage',
      'Birch FamilyViewer',
    ])
    expect(api.fetchMe).toHaveBeenCalledWith('access-token-1')
  })

  it('says so when the user belongs to no tree', async () => {
    renderApp({ auth: fakeAuth(USER), api: fakeApi({ userId: 'user-1', trees: [] }) })
    expect(await screen.findByText(/haven't been added to a family tree yet/)).toBeDefined()
  })

  it("links to Cognito's page for adding a passkey", async () => {
    renderApp({ auth: fakeAuth(USER) })
    const link = await screen.findByRole('link', { name: 'Add a passkey' })
    expect(link.getAttribute('href')).toBe(PASSKEY_URL)
  })

  it('links to the privacy policy', async () => {
    renderApp({ auth: fakeAuth(USER) })
    await screen.findByRole('heading', { name: 'Hello, person@example.com' })
    expect(screen.getByRole('link', { name: 'Privacy' }).getAttribute('href')).toBe('/privacy')
  })

  it('signs out', async () => {
    const { auth } = renderApp({ auth: fakeAuth(USER) })
    fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }))
    expect(auth.signOut).toHaveBeenCalledTimes(1)
  })

  it('greets without an email when the token has none', async () => {
    renderApp({ auth: fakeAuth({ email: undefined, accessToken: 't' }) })
    expect(await screen.findByRole('heading', { name: 'Hello' })).toBeDefined()
  })
})

describe('the page for managing a tree', () => {
  it('links to it from each tree the user owns, and from no other', async () => {
    renderApp({ auth: fakeAuth(USER) })
    const link = await screen.findByRole('link', { name: 'Manage Ash Family' })
    expect(link.getAttribute('href')).toBe('/trees/tree-a/manage')
    expect(screen.queryByRole('link', { name: 'Manage Birch Family' })).toBeNull()
  })

  it('shows the owner the import, export and clear sections for that tree', async () => {
    renderApp({ path: '/trees/tree-a/manage', auth: fakeAuth(USER) })
    expect(await screen.findByRole('heading', { level: 2, name: 'Ash Family' })).toBeDefined()
    for (const name of ['Import a GEDCOM file', 'Download a copy', 'Clear the tree']) {
      expect(screen.getByRole('heading', { level: 3, name })).toBeDefined()
    }
    expect(screen.getByRole('link', { name: 'Back to your trees' }).getAttribute('href')).toBe('/')
    expect(screen.queryByRole('heading', { name: 'Your family trees' })).toBeNull()
  })

  it.each([
    ['a viewer of the tree', '/trees/tree-b/manage'],
    ['someone outside the tree', '/trees/tree-z/manage'],
  ])("doesn't show it to %s", async (_, path) => {
    const api = fakeApi(ME)
    renderApp({ path, auth: fakeAuth(USER), api })
    expect(
      await screen.findByText("Only the tree's owner can import, export or clear it."),
    ).toBeDefined()
    expect(screen.queryByRole('heading', { name: 'Import a GEDCOM file' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Back to your trees' })).toBeDefined()
    expect(api.startImport).not.toHaveBeenCalled()
  })
})

describe('API errors', () => {
  it('asks the user to sign in again when the API says the session has ended', async () => {
    const { auth } = renderApp({
      auth: fakeAuth(USER),
      api: fakeApi(new ApiError(401, 'GET /api/me: 401')),
    })
    expect((await screen.findByRole('alert')).textContent).toMatch(/session has ended/)
    fireEvent.click(screen.getByRole('button', { name: 'Sign in again' }))
    expect(auth.signIn).toHaveBeenCalledTimes(1)
  })

  it('offers to try again when the trees fail to load, and loads them', async () => {
    const { api } = renderApp({
      auth: fakeAuth(USER),
      api: fakeApi(new ApiError(500, 'GET /api/me: 500'), ME),
    })
    expect((await screen.findByRole('alert')).textContent).toMatch(/couldn't load your trees/)
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Ash Family')).toBeDefined()
    expect(api.fetchMe).toHaveBeenCalledTimes(2)
  })
})

describe('the sign-in callback', () => {
  it('finishes sign-in once, even when React runs start-up twice', async () => {
    const retryStore = memoryStore({ [LINKING_RETRY_KEY]: 'started' })
    const { auth, replaceUrl } = renderApp({
      path: '/auth/callback?code=abc&state=xyz',
      retryStore,
      strict: true,
    })
    expect(await screen.findByRole('heading', { name: 'Hello, person@example.com' })).toBeDefined()
    expect(auth.completeSignIn).toHaveBeenCalledTimes(1)
    expect(auth.completeSignIn).toHaveBeenCalledWith(
      'https://site.example.com/auth/callback?code=abc&state=xyz',
    )
    expect(replaceUrl).toHaveBeenCalledWith('/')
    expect(retryStore.values.has(LINKING_RETRY_KEY)).toBe(false)
  })

  it('shows a generic message when the code exchange fails, and lets the user try again', async () => {
    const auth = fakeAuth()
    auth.completeSignIn.mockRejectedValue(new Error('invalid_grant'))
    renderApp({ path: '/auth/callback?code=abc&state=xyz', auth })
    expect((await screen.findByRole('alert')).textContent).toBe(
      "Sign-in didn't work. Please try again.",
    )
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(auth.signIn).toHaveBeenCalledTimes(1)
  })

  it("shows the sign-in trigger's message for an uninvited Google account", async () => {
    renderApp({
      path: callbackError("PreSignUp failed with error This email address hasn't been invited.. "),
    })
    expect((await screen.findByRole('alert')).textContent).toBe(
      "This email address hasn't been invited.",
    )
    expect(screen.getByRole('button', { name: 'Try again' })).toBeDefined()
  })

  it('never shows text from the address bar that the trigger could not have sent', async () => {
    renderApp({ path: callbackError('PreSignUp failed with error Call 555-0100 now. ') })
    expect((await screen.findByRole('alert')).textContent).toBe(
      "Sign-in didn't work. Please try again.",
    )
    expect(screen.queryByText(/555-0100/)).toBeNull()
  })

  it('starts sign-in again once after the Google linking error', async () => {
    const retryStore = memoryStore()
    const { auth } = renderApp({
      path: callbackError('Already found an entry for username Google_123. '),
      retryStore,
    })
    await vi.waitFor(() => {
      expect(auth.signIn).toHaveBeenCalledTimes(1)
    })
    expect(retryStore.values.get(LINKING_RETRY_KEY)).toBe('started')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('shows a friendly message if the linking error happens again', async () => {
    const retryStore = memoryStore({ [LINKING_RETRY_KEY]: 'started' })
    const { auth } = renderApp({
      path: callbackError('Already found an entry for username Google_123. '),
      retryStore,
    })
    expect((await screen.findByRole('alert')).textContent).toMatch(/sign in again/)
    expect(auth.signIn).not.toHaveBeenCalled()
    expect(retryStore.values.has(LINKING_RETRY_KEY)).toBe(false)
  })

  it('goes home when Cognito sends back neither a code nor an error', async () => {
    const { auth, replaceUrl } = renderApp({ path: '/auth/callback', auth: fakeAuth(USER) })
    expect(await screen.findByRole('heading', { name: 'Hello, person@example.com' })).toBeDefined()
    expect(replaceUrl).toHaveBeenCalledWith('/')
    expect(auth.completeSignIn).not.toHaveBeenCalled()
  })
})
