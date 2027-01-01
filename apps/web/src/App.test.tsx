import type { Me, TreeGraph } from '@dendrogeny/domain'
import { focusManager } from '@tanstack/react-query'
import { createMemoryHistory } from '@tanstack/react-router'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type Api } from './api.ts'
import { SOURCE_CODE_URL } from './about/AboutPage.tsx'
import { App, LINKING_RETRY_KEY, RETURN_PATH_KEY } from './App.tsx'
import type { AuthClient, SignedInUser } from './auth/auth-client.ts'
import { createQueryClient } from './query-client.ts'
import {
  CHILD,
  clearJobs,
  EMPTY_GRAPH,
  fakeApi,
  GRAPH,
  inTurn,
  pending,
  UNNAMED,
} from './testing/fake-api.ts'

afterEach(() => {
  cleanup()
  focusManager.setFocused(undefined)
})

const SITE = 'Example Family Tree'
const CONTACT = 'privacy@example.com'
const CREATOR = 'Avery Example'
const USER: SignedInUser = { email: 'person@example.com', accessToken: 'access-token-1' }
const PASSKEY_URL = 'https://auth.example.com/passkeys/add?client_id=c&redirect_uri=r'
const OWNED = { treeId: 'tree-a', name: 'Ash Family', role: 'owner' } as const
const VIEWED = { treeId: 'tree-b', name: 'Birch Family', role: 'viewer' } as const
const ME: Me = { userId: 'user-1', trees: [OWNED, VIEWED] }
const ONE_TREE: Me = { userId: 'user-1', trees: [VIEWED] }

function fakeAuth(user: SignedInUser | null = null) {
  return {
    getUser: vi.fn<AuthClient['getUser']>(() => Promise.resolve(user)),
    signIn: vi.fn<AuthClient['signIn']>(() => Promise.resolve()),
    completeSignIn: vi.fn<AuthClient['completeSignIn']>(() => Promise.resolve(USER)),
    signOut: vi.fn<AuthClient['signOut']>(() => Promise.resolve()),
    addPasskeyUrl: vi.fn<AuthClient['addPasskeyUrl']>(() => PASSKEY_URL),
  }
}

/** An API that answers /api/me and the graph with the results given in turn. */
function treeApi({
  me = [ME],
  graph = [GRAPH],
  ...overrides
}: { me?: (Me | Error)[]; graph?: (TreeGraph | Error)[] } & Partial<Api> = {}) {
  return fakeApi({ fetchMe: inTurn(...me), fetchGraph: inTurn(...graph), ...overrides })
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
  auth = fakeAuth(USER),
  api = treeApi(),
  sessionStore = memoryStore(),
  strict = false,
}: {
  path?: string
  auth?: ReturnType<typeof fakeAuth>
  api?: ReturnType<typeof fakeApi>
  sessionStore?: ReturnType<typeof memoryStore>
  strict?: boolean
} = {}) {
  const history = createMemoryHistory({ initialEntries: [path] })
  const queryClient = createQueryClient({ retry: false })
  const app = (
    <App
      siteName={SITE}
      contactEmail={CONTACT}
      creatorName={CREATOR}
      auth={auth}
      api={api}
      history={history}
      sessionStore={sessionStore}
      queryClient={queryClient}
    />
  )
  render(strict ? <StrictMode>{app}</StrictMode> : app)
  return { auth, api, history, sessionStore, queryClient }
}

const pageHeading = (name: string | RegExp) => screen.findByRole('heading', { level: 1, name })

/** An illustration (#181), found by name: decoration, so hidden from screen readers. */
function decoration(name: string) {
  const svg = document.querySelector(`svg[data-picture="${name}"]`)
  expect(svg, name).not.toBeNull()
  expect(svg?.getAttribute('aria-hidden')).toBe('true')
  return svg as Element
}

/** True when `first` comes before `second` in the page. */
const before = (first: Node, second: Node) =>
  (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0

/** Opens a header menu (#172): Tree inside a tree, or the profile menu, Your account. */
function openMenu(button: 'Tree' | 'Your account') {
  fireEvent.click(within(screen.getByRole('banner')).getByRole('button', { name: button }))
  return screen.getByRole('list', { name: button })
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
    const { auth, api } = renderApp({ auth: fakeAuth() })
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in' }))
    expect(screen.getByRole('heading', { level: 1, name: SITE })).toBeDefined()
    expect(screen.getByText(/Only invited people can sign in/)).toBeDefined()
    expect(auth.signIn).toHaveBeenCalledTimes(1)
    expect(api.fetchMe).not.toHaveBeenCalled()
    expect(document.title).toBe(SITE)
  })

  it('shows the welcome picture above the sign-in button (#181)', async () => {
    renderApp({ auth: fakeAuth() })
    const button = await screen.findByRole('button', { name: 'Sign in' })
    expect(before(decoration('welcome'), button)).toBe(true)
  })

  it('links to the privacy policy', async () => {
    renderApp({ auth: fakeAuth() })
    await screen.findByRole('button', { name: 'Sign in' })
    expect(screen.getByRole('link', { name: 'Privacy' }).getAttribute('href')).toBe('/privacy')
  })

  it('links to the help page (#126)', async () => {
    renderApp({ auth: fakeAuth() })
    await screen.findByRole('button', { name: 'Sign in' })
    expect(screen.getByRole('link', { name: 'Help' }).getAttribute('href')).toBe('/help')
  })

  it('has About, Help and Privacy in the footer (#179)', async () => {
    renderApp({ auth: fakeAuth() })
    await screen.findByRole('button', { name: 'Sign in' })
    // Inside main on the welcome page, so the footer element rather than a landmark.
    const footer = within(document.querySelector('footer') as HTMLElement)
    expect(
      footer.getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual([
      ['About', '/about'],
      ['Help', '/help'],
      ['Privacy', '/privacy'],
    ])
  })

  it('shows the welcome at any address, and remembers it for after signing in', async () => {
    const path = `/trees/tree-a/people/${CHILD}`
    const { auth, api, sessionStore } = renderApp({ path, auth: fakeAuth() })
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in' }))
    expect(sessionStore.values.get(RETURN_PATH_KEY)).toBe(path)
    expect(auth.signIn).toHaveBeenCalledTimes(1)
    expect(api.fetchGraph).not.toHaveBeenCalled()
  })
})

describe('the privacy policy', () => {
  it('shows the site name and contact address without signing in or calling the API', async () => {
    const { auth, api } = renderApp({ path: '/privacy', auth: fakeAuth() })
    expect(await screen.findByRole('heading', { level: 1, name: 'Privacy' })).toBeDefined()
    expect(screen.getByText(/Last updated \d{1,2} \w+ \d{4}/)).toBeDefined()
    expect(screen.getByText(new RegExp(`^${SITE} is a private family tree`))).toBeDefined()
    expect(screen.getByRole('link', { name: CONTACT }).getAttribute('href')).toBe(
      `mailto:${CONTACT}`,
    )
    expect(auth.getUser).not.toHaveBeenCalled()
    expect(auth.completeSignIn).not.toHaveBeenCalled()
    expect(api.fetchMe).not.toHaveBeenCalled()
    expect(document.title).toBe(`Privacy · ${SITE}`)
  })

  it('covers what the Google consent screen and the issue require', async () => {
    renderApp({ path: '/privacy', auth: fakeAuth() })
    await screen.findByRole('heading', { level: 1, name: 'Privacy' })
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

  it('covers photos and documents (#238)', async () => {
    renderApp({ path: '/privacy', auth: fakeAuth() })
    await screen.findByRole('heading', { level: 1, name: 'Privacy' })
    expect(screen.getByText(/^Photos and PDFs that members add/)).toBeDefined()
    expect(
      screen.getByText(/including where it was taken, are removed before it's sent/),
    ).toBeDefined()
  })

  it('says who sees members’ email addresses, and what the person who runs the site can see (#116)', async () => {
    renderApp({ path: '/privacy', auth: fakeAuth() })
    await screen.findByRole('heading', { level: 1, name: 'Privacy' })
    expect(screen.getByText(/Owners of a tree see the email address and role/)).toBeDefined()
    expect(
      screen.getByText(new RegExp(`The person who runs ${SITE} can see every member`)),
    ).toBeDefined()
    expect(screen.getByText(/only as a member of it, which its owners can see/)).toBeDefined()
  })

  it('says any member can download the tree as a file (#193)', async () => {
    renderApp({ path: '/privacy', auth: fakeAuth() })
    await screen.findByRole('heading', { level: 1, name: 'Privacy' })
    expect(
      screen.getByText(/Any member can download the whole tree as a GEDCOM file/),
    ).toBeDefined()
  })

  it('says a member can clone the tree into one of their own, which removals miss (#219)', async () => {
    renderApp({ path: '/privacy', auth: fakeAuth() })
    await screen.findByRole('heading', { level: 1, name: 'Privacy' })
    expect(
      screen.getByText(/A member who owns a tree can also clone this one into a new tree/),
    ).toBeDefined()
    expect(screen.getByText(/have to be removed from each copy separately/)).toBeDefined()
  })

  it('says what the history keeps, who sees it and how long it lasts (#195)', async () => {
    renderApp({ path: '/privacy', auth: fakeAuth() })
    await screen.findByRole('heading', { level: 1, name: 'Privacy' })
    expect(
      screen.getByText(
        /A history of each tree: who changed which records, when, and what they held before and after/,
      ),
    ).toBeDefined()
    expect(
      screen.getByText(/Every member of a tree can see its history, with the name each member/),
    ).toBeDefined()
    expect(
      screen.getByText(/kept as long as the tree is, even if it's cleared, and deleted with it/),
    ).toBeDefined()
  })

  it('says details removed on request go from the history too (#196)', async () => {
    renderApp({ path: '/privacy', auth: fakeAuth() })
    await screen.findByRole('heading', { level: 1, name: 'Privacy' })
    expect(screen.getByText(/removed from the tree and its history/)).toBeDefined()
  })

  it('says members can leave a tree themselves, and what happens to their account (#119)', async () => {
    renderApp({ path: '/privacy', auth: fakeAuth() })
    await screen.findByRole('heading', { level: 1, name: 'Privacy' })
    expect(screen.getByText(/choose Tree at the top, then Leave this tree/)).toBeDefined()
    expect(
      screen.getByText(/If you leave your only tree, your account is deleted too/),
    ).toBeDefined()
  })

  it('says members can delete their own account from the app (#121)', async () => {
    renderApp({ path: '/privacy', auth: fakeAuth() })
    await screen.findByRole('heading', { level: 1, name: 'Privacy' })
    expect(
      screen.getByText(
        /To delete your account, choose your initials at the top right, then Your account/,
      ),
    ).toBeDefined()
  })

  it('links back to the home page', async () => {
    renderApp({ path: '/privacy', auth: fakeAuth() })
    expect(
      (await screen.findByRole('link', { name: `Back to ${SITE}` })).getAttribute('href'),
    ).toBe('/')
  })
})

describe('the help page (#126)', () => {
  const helpHeading = () => pageHeading(`Getting started with ${SITE}`)

  it('shows without signing in or calling the API', async () => {
    const { auth, api } = renderApp({ path: '/help', auth: fakeAuth() })
    await helpHeading()
    expect(auth.getUser).not.toHaveBeenCalled()
    expect(auth.completeSignIn).not.toHaveBeenCalled()
    expect(api.fetchMe).not.toHaveBeenCalled()
    expect(document.title).toBe(`Help · ${SITE}`)
  })

  it('has a short section for each thing a new member does, in order', async () => {
    renderApp({ path: '/help', auth: fakeAuth() })
    await helpHeading()
    expect(
      screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent),
    ).toEqual([
      'Signing in',
      'Finding yourself',
      'Reading the tree',
      'Searching',
      'How are we related?',
      'Printing and saving',
      'Adding relatives',
      'Photos and documents',
      'Merging someone entered twice',
      'Seeing what changed',
      'Downloading a copy',
      'Cloning a tree',
      'Looking after a tree',
      'Questions',
    ])
  })

  it('says any member can download the tree, and to share the file with care (#193)', async () => {
    renderApp({ path: '/help', auth: fakeAuth() })
    await helpHeading()
    expect(screen.getByText(/choose Tree at the top, then Download as GEDCOM/)).toBeDefined()
    expect(screen.getByText(/share it only with people you trust/)).toBeDefined()
    expect(screen.queryByText(/import or export the tree/)).toBeNull()
  })

  it('explains cloning: who can, how, and what the copy has and leaves out (#219)', async () => {
    renderApp({ path: '/help', auth: fakeAuth() })
    await helpHeading()
    expect(screen.getByText(/choose Tree at the top, then Clone this tree/)).toBeDefined()
    expect(screen.getByText(/If you own a tree, you can clone any tree you're in/)).toBeDefined()
    expect(screen.getByText(/Changes to one don't reach the other/)).toBeDefined()
    expect(screen.getByText(/members, "This is me" links and history aren't copied/)).toBeDefined()
  })

  it('says how to sign in: a code by email, Google, and adding a passkey', async () => {
    renderApp({ path: '/help', auth: fakeAuth() })
    await helpHeading()
    expect(screen.getByText(/We email you a code to type in: there's no password/)).toBeDefined()
    expect(screen.getByText(/sign in with Google instead/)).toBeDefined()
    expect(
      screen.getByText(/choose your initials at the top right, then Add a passkey/),
    ).toBeDefined()
  })

  it('says how to find yourself and say This is me', async () => {
    renderApp({ path: '/help', auth: fakeAuth() })
    await helpHeading()
    expect(
      screen.getByText(/Search for your name, open your page, then choose More and This is me/),
    ).toBeDefined()
  })

  it('explains the lines, with a key that names each kind in words', async () => {
    renderApp({ path: '/help', auth: fakeAuth() })
    await helpHeading()
    const key = screen.getByRole('list', { name: 'Kinds of line' })
    expect(
      within(key)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([
      'Solid: a birth parent',
      'Dashed: adopted or foster',
      'Dotted: step, other, or not recorded',
    ])
    expect(screen.getByText(/Tap someone to center the tree on them/)).toBeDefined()
    expect(screen.getByText(/choose Options above the tree, then More or Fewer/)).toBeDefined()
  })

  it('names the buttons for search, relationships, printing and adding relatives', async () => {
    renderApp({ path: '/help', auth: fakeAuth() })
    await helpHeading()
    for (const words of [
      /Search people box/,
      /choose How are we related\?/,
      /Print or Save as image/,
      /In the Family section of someone's page, choose Add a parent, Add a partner, Add a child with one of their partners, or Add a brother or sister/,
      /choose More, then Family links/,
    ]) {
      expect(screen.getByText(words)).toBeDefined()
    }
  })

  it('points owners to Manage this tree, without explaining its tools', async () => {
    renderApp({ path: '/help', auth: fakeAuth() })
    await helpHeading()
    expect(screen.getByText(/choose Tree at the top, then Manage this tree/)).toBeDefined()
  })

  it.each([
    ['Reading the tree', /^Tapping a box centers the tree on that person/],
    ['Printing and saving', /^The Options panel/],
    ['Adding relatives', /^A person's Family section/],
  ])('has a described picture in "%s" (#181)', async (section, name) => {
    renderApp({ path: '/help', auth: fakeAuth() })
    await helpHeading()
    const picture = screen.getByRole('img', { name })
    expect(picture.closest('section')?.querySelector('h2')?.textContent).toBe(section)
  })

  it('links to the contact address, the privacy policy and back to the home page', async () => {
    renderApp({ path: '/help', auth: fakeAuth() })
    await helpHeading()
    expect(screen.getByRole('link', { name: CONTACT }).getAttribute('href')).toBe(
      `mailto:${CONTACT}`,
    )
    expect(screen.getByRole('link', { name: 'Privacy' }).getAttribute('href')).toBe('/privacy')
    expect(screen.getByRole('link', { name: `Back to ${SITE}` }).getAttribute('href')).toBe('/')
  })
})

describe('the about page (#179)', () => {
  const aboutHeading = () => pageHeading(`About ${SITE}`)

  it('shows without signing in or calling the API', async () => {
    const { auth, api } = renderApp({ path: '/about', auth: fakeAuth() })
    await aboutHeading()
    expect(auth.getUser).not.toHaveBeenCalled()
    expect(auth.completeSignIn).not.toHaveBeenCalled()
    expect(api.fetchMe).not.toHaveBeenCalled()
    expect(document.title).toBe(`About · ${SITE}`)
  })

  it("keeps the text pages' width and shows the oak", async () => {
    renderApp({ path: '/about', auth: fakeAuth() })
    const main = (await aboutHeading()).closest('main')
    expect(main?.className).toContain('max-w-2xl')
    expect(main?.querySelector('svg[aria-hidden="true"]')).not.toBeNull()
  })

  it('says who built it, from the configured name, and why', async () => {
    renderApp({ path: '/about', auth: fakeAuth() })
    await aboutHeading()
    expect(
      screen.getByText(
        `${SITE} was built by ${CREATOR} as a safe, private place for a family to work on its history together.`,
      ),
    ).toBeDefined()
    expect(
      screen.getByText(
        /It's also a way to keep development skills sharp and to try newer ways of building software, including working with AI/,
      ),
    ).toBeDefined()
  })

  it('links to the source code, Help, Privacy and back to the home page', async () => {
    renderApp({ path: '/about', auth: fakeAuth() })
    await aboutHeading()
    expect(screen.getByRole('link', { name: 'source code on GitHub' }).getAttribute('href')).toBe(
      SOURCE_CODE_URL,
    )
    expect(screen.getByRole('link', { name: 'Help' }).getAttribute('href')).toBe('/help')
    expect(screen.getByRole('link', { name: 'Privacy' }).getAttribute('href')).toBe('/privacy')
    expect(screen.getByRole('link', { name: `Back to ${SITE}` }).getAttribute('href')).toBe('/')
  })

  it('is linked from the profile menu once signed in', async () => {
    renderApp({ path: '/trees/tree-b', api: treeApi({ me: [ONE_TREE] }) })
    await pageHeading('Family tree')
    expect(
      within(openMenu('Your account')).getByRole('link', { name: 'About' }).getAttribute('href'),
    ).toBe('/about')
  })
})

describe('the goodbye page (#121)', () => {
  it('says the account has gone, without signing in or calling the API', async () => {
    const { auth, api } = renderApp({ path: '/goodbye', auth: fakeAuth() })
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Your account has been deleted' }),
    ).toBeDefined()
    expect(
      screen.getByText(/You've been signed out. If you're invited again, you can sign in again./),
    ).toBeDefined()
    expect(auth.getUser).not.toHaveBeenCalled()
    expect(api.fetchMe).not.toHaveBeenCalled()
    expect(document.title).toBe(`Goodbye · ${SITE}`)
    expect(screen.getByRole('link', { name: 'Privacy' }).getAttribute('href')).toBe('/privacy')
  })
})

describe('the list of trees', () => {
  it('lists each tree with its role, linking to the tree, and to Manage for owners', async () => {
    const { api } = renderApp()
    await pageHeading('Your family trees')
    const list = await screen.findByRole('list', { name: 'Your family trees' })
    const items = within(list).getAllByRole('listitem')
    expect(items.map((item) => item.textContent)).toEqual([
      'Ash FamilyOwnerManage',
      'Birch FamilyViewer',
    ])
    expect(within(list).getByRole('link', { name: 'Ash Family' }).getAttribute('href')).toBe(
      '/trees/tree-a',
    )
    expect(within(list).getByRole('link', { name: 'Manage Ash Family' }).getAttribute('href')).toBe(
      '/trees/tree-a/manage',
    )
    expect(within(list).queryByRole('link', { name: 'Manage Birch Family' })).toBeNull()
    expect(screen.getByText('Signed in as person@example.com')).toBeDefined()
    expect(api.fetchMe).toHaveBeenCalledWith(USER.accessToken)
    expect(api.fetchGraph).not.toHaveBeenCalled()
    expect(document.title).toBe(`Your trees · ${SITE}`)
  })

  it('shows the oak beside the site name in the header, linking home (#178)', async () => {
    renderApp()
    await pageHeading('Your family trees')
    const link = within(screen.getByRole('banner')).getByRole('link', { name: SITE })
    expect(link.getAttribute('href')).toBe('/')
    expect(link.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
  })

  it('goes straight to the tree when there is only one, replacing the address', async () => {
    const { api, history } = renderApp({ api: treeApi({ me: [ONE_TREE] }) })
    await pageHeading('Family tree')
    expect(history.location.pathname).toBe('/trees/tree-b')
    expect(history.length).toBe(1)
    expect(api.fetchGraph).toHaveBeenCalledWith(USER.accessToken, 'tree-b', undefined)
  })

  it('lets someone who has just chosen another page go there, not to their only tree', async () => {
    let answer: (me: Me) => void = () => undefined
    const fetchMe = () => new Promise<Me>((resolve) => (answer = resolve))
    const { history } = renderApp({ api: treeApi({ fetchMe }) })
    await pageHeading('Your family trees')
    // /api/me answers just after the click, while the account page's code is still loading.
    fireEvent.click(within(openMenu('Your account')).getByRole('link', { name: 'Your account' }))
    answer(ONE_TREE)
    await pageHeading('Your account')
    expect(history.location.pathname).toBe('/account')
  })

  it('says so when the user belongs to no tree', async () => {
    renderApp({ api: treeApi({ me: [{ userId: 'user-1', trees: [] }] }) })
    expect(await screen.findByText(/haven't been added to a family tree yet/)).toBeDefined()
  })

  it('shows the acorn and sprout beside that, for anyone in no tree, the admin too (#181)', async () => {
    renderApp({ api: treeApi({ me: [{ userId: 'user-1', trees: [] }] }) })
    const words = await screen.findByText(/haven't been added to a family tree yet/)
    expect(before(decoration('no-trees'), words)).toBe(true)
    cleanup()
    renderApp({ api: treeApi({ me: [{ userId: 'user-1', trees: [], admin: true }] }) })
    await screen.findByText(/You're the site's admin, and not a member of any tree/)
    decoration('no-trees')
  })

  it("links to Cognito's page for adding a passkey", async () => {
    renderApp()
    await pageHeading('Your family trees')
    const link = screen.getByRole('link', { name: 'Add a passkey' })
    expect(link.getAttribute('href')).toBe(PASSKEY_URL)
  })

  it("doesn't say who is signed in when the token has no email", async () => {
    renderApp({ auth: fakeAuth({ email: undefined, accessToken: 't' }) })
    await pageHeading('Your family trees')
    expect(screen.queryByText(/Signed in as/)).toBeNull()
  })

  it('links to the privacy policy', async () => {
    renderApp()
    await pageHeading('Your family trees')
    expect(screen.getByRole('link', { name: 'Privacy' }).getAttribute('href')).toBe('/privacy')
  })
})

describe("a tree's header and menu", () => {
  it("names the tree, linking to the tree's home", async () => {
    renderApp({ path: `/trees/tree-a/people/${CHILD}` })
    await pageHeading('Wren Larkspur')
    const banner = screen.getByRole('banner')
    expect(within(banner).getByRole('link', { name: 'Ash Family' }).getAttribute('href')).toBe(
      '/trees/tree-a',
    )
  })

  it('shows the oak beside the name, inside the same link, hidden from screen readers (#178)', async () => {
    renderApp({ path: `/trees/tree-a/people/${CHILD}` })
    await pageHeading('Wren Larkspur')
    const link = within(screen.getByRole('banner')).getByRole('link', { name: 'Ash Family' })
    const oak = link.querySelector('svg')
    expect(oak?.getAttribute('aria-hidden')).toBe('true')
    expect(link.textContent).toBe('Ash Family')
  })

  it('offers an owner their trees and Manage in the Tree menu, and a passkey and signing out in the profile menu (#172)', async () => {
    renderApp({ path: '/trees/tree-a' })
    await pageHeading('Family tree')
    const button = screen.getByRole('button', { name: 'Tree' })
    expect(button.getAttribute('aria-expanded')).toBe('false')
    const menu = openMenu('Tree')
    expect(button.getAttribute('aria-expanded')).toBe('true')
    expect(within(menu).getByRole('link', { name: 'Your trees' }).getAttribute('href')).toBe('/')
    expect(within(menu).getByRole('link', { name: 'Manage this tree' }).getAttribute('href')).toBe(
      '/trees/tree-a/manage',
    )
    const profile = openMenu('Your account')
    expect(within(profile).getByRole('link', { name: 'Add a passkey' }).getAttribute('href')).toBe(
      PASSKEY_URL,
    )
    expect(within(profile).getByRole('button', { name: 'Sign out' })).toBeDefined()
  })

  it('links to the help page (#126)', async () => {
    renderApp({ path: '/trees/tree-b', api: treeApi({ me: [ONE_TREE] }) })
    await pageHeading('Family tree')
    expect(
      within(openMenu('Your account')).getByRole('link', { name: 'Help' }).getAttribute('href'),
    ).toBe('/help')
  })

  it("doesn't offer Manage to a viewer, or Your trees to someone with one tree", async () => {
    renderApp({ path: '/trees/tree-b', api: treeApi({ me: [ONE_TREE] }) })
    await pageHeading('Family tree')
    const menu = openMenu('Tree')
    expect(within(menu).queryByRole('link', { name: 'Manage this tree' })).toBeNull()
    expect(within(menu).queryByRole('link', { name: 'Your trees' })).toBeNull()
  })

  it('closes on Escape, returning focus to the menu button', async () => {
    renderApp({ path: '/trees/tree-a' })
    await pageHeading('Family tree')
    const menu = openMenu('Tree')
    fireEvent.keyDown(menu, { key: 'Escape' })
    expect(screen.queryByRole('list', { name: 'Tree' })).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Tree' }))
  })

  it('signs out, forgetting every tree it loaded', async () => {
    const { auth, queryClient } = renderApp({ path: '/trees/tree-a' })
    await pageHeading('Family tree')
    fireEvent.click(within(openMenu('Your account')).getByRole('button', { name: 'Sign out' }))
    await waitFor(() => {
      expect(auth.signOut).toHaveBeenCalledTimes(1)
    })
    expect(queryClient.getQueryCache().getAll()).toEqual([])
  })
})

describe("loading a tree's graph", () => {
  it('says the tree is loading', async () => {
    renderApp({ path: '/trees/tree-a', api: treeApi({ fetchGraph: () => pending() }) })
    const status = await screen.findByText('Loading the tree…')
    expect(status.getAttribute('role')).toBe('status')
    // The rocking acorn (#178).
    expect(status.querySelector('svg')?.getAttribute('data-wait')).toBe('short')
  })

  it('loads it once and shares it between pages', async () => {
    const { api } = renderApp({ path: `/trees/tree-a/people/${CHILD}` })
    await pageHeading('Wren Larkspur')
    const link = screen.getByRole('link', { name: 'Show in tree' })
    expect(link.getAttribute('href')).toBe(`/trees/tree-a?person=${CHILD}`)
    fireEvent.click(link)
    await pageHeading('Family tree')
    expect(api.fetchGraph).toHaveBeenCalledTimes(1)
  })

  it('checks again with the copy it has when the tab regains focus', async () => {
    const { api } = renderApp({ path: '/trees/tree-a' })
    await pageHeading('Family tree')
    act(() => {
      focusManager.setFocused(false)
      focusManager.setFocused(true)
    })
    await waitFor(() => {
      expect(api.fetchGraph).toHaveBeenCalledTimes(2)
    })
    expect(api.fetchGraph).toHaveBeenLastCalledWith(USER.accessToken, 'tree-a', GRAPH)
  })

  it('offers to try again when it fails, and loads it', async () => {
    const { api } = renderApp({
      path: '/trees/tree-a',
      api: treeApi({ graph: [new TypeError('Failed to fetch'), GRAPH] }),
    })
    expect((await screen.findByRole('alert')).textContent).toBe("We couldn't load the tree.")
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await pageHeading('Family tree')
    expect(api.fetchGraph).toHaveBeenCalledTimes(2)
  })

  it('asks the user to sign in again when the session has ended, and comes back here', async () => {
    const { auth, sessionStore } = renderApp({
      path: '/trees/tree-a',
      api: treeApi({ graph: [new ApiError(401, 'GET graph: 401', 'unauthenticated')] }),
    })
    expect((await screen.findByRole('alert')).textContent).toMatch(/session has ended/)
    fireEvent.click(screen.getByRole('button', { name: 'Sign in again' }))
    expect(auth.signIn).toHaveBeenCalledTimes(1)
    expect(sessionStore.values.get(RETURN_PATH_KEY)).toBe('/trees/tree-a')
  })

  it("says a tree isn't there, without asking for it, when the user isn't a member", async () => {
    const { api } = renderApp({ path: '/trees/tree-z' })
    await pageHeading('Tree not found')
    expect(screen.getByText("This tree doesn't exist, or you aren't a member of it.")).toBeDefined()
    expect(screen.getByRole('link', { name: 'Your trees' }).getAttribute('href')).toBe('/')
    expect(api.fetchGraph).not.toHaveBeenCalled()
  })
})

describe('the tree page', () => {
  it('has a title that names the page, not a person', async () => {
    renderApp({ path: `/trees/tree-a?person=${CHILD}` })
    await pageHeading('Family tree')
    expect(document.title).toBe(`Family tree · ${SITE}`)
  })

  it("ignores search parameters it can't read", async () => {
    renderApp({ path: '/trees/tree-a?person=not-an-id&up=many&down=-1' })
    await pageHeading('Family tree')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('says an empty tree is empty, offering its owner an import', async () => {
    renderApp({ path: '/trees/tree-a', api: treeApi({ graph: [EMPTY_GRAPH] }) })
    expect(await screen.findByText('This tree is empty.')).toBeDefined()
    expect(screen.getByRole('link', { name: 'Import a GEDCOM file' }).getAttribute('href')).toBe(
      '/trees/tree-a/manage',
    )
  })

  it("doesn't offer a viewer an import", async () => {
    renderApp({ path: '/trees/tree-b', api: treeApi({ graph: [EMPTY_GRAPH] }) })
    expect(await screen.findByText('This tree is empty.')).toBeDefined()
    expect(screen.queryByRole('link', { name: 'Import a GEDCOM file' })).toBeNull()
  })

  it('shows the sprout and faint oak above "Add the first person" (#181)', async () => {
    renderApp({ path: '/trees/tree-a', api: treeApi({ graph: [EMPTY_GRAPH] }) })
    const add = await screen.findByRole('link', { name: 'Add the first person' })
    expect(before(decoration('empty-tree'), add)).toBe(true)
    expect(before(decoration('empty-tree'), screen.getByText('This tree is empty.'))).toBe(true)
  })

  it('shows a viewer the same picture', async () => {
    renderApp({ path: '/trees/tree-b', api: treeApi({ graph: [EMPTY_GRAPH] }) })
    await screen.findByText('This tree is empty.')
    decoration('empty-tree')
  })
})

describe('the person page', () => {
  it("shows the person's name, with a title that doesn't", async () => {
    renderApp({ path: `/trees/tree-a/people/${CHILD}` })
    await pageHeading('Wren Larkspur')
    expect(document.title).toBe(`Person · ${SITE}`)
  })

  it('says when no name was recorded', async () => {
    renderApp({ path: `/trees/tree-a/people/${UNNAMED}` })
    await pageHeading('No name recorded')
  })

  it('says when no one in the tree has that address', async () => {
    renderApp({ path: '/trees/tree-a/people/55555555-5555-4555-8555-555555555555' })
    await pageHeading('Person not found')
    expect(screen.getByRole('link', { name: 'Back to the tree' }).getAttribute('href')).toBe(
      '/trees/tree-a',
    )
  })
})

describe('the relationship page', () => {
  it('is there to be built, with its own title', async () => {
    renderApp({ path: `/trees/tree-a/relationship?a=${CHILD}&b=nobody` })
    await pageHeading('How are we related?')
    expect(document.title).toBe(`Relationship · ${SITE}`)
  })
})

describe('the download page (#193)', () => {
  it('lets a viewer download the tree, with a word about sharing it', async () => {
    const { api } = renderApp({ path: '/trees/tree-b/download' })
    await pageHeading('Download as GEDCOM')
    expect(document.title).toBe(`Download · ${SITE}`)
    expect(screen.getByText(/A GEDCOM 5\.5\.1 file with everyone in the tree/)).toBeDefined()
    expect(screen.getByText(/It holds living relatives' names, dates and places/)).toBeDefined()
    expect(screen.getByRole('button', { name: 'Download GEDCOM' })).toBeDefined()
    // Nothing is prepared until the member asks.
    expect(api.startExport).not.toHaveBeenCalled()
  })

  it('lets the owner download the tree too', async () => {
    renderApp({ path: '/trees/tree-a/download' })
    await pageHeading('Download as GEDCOM')
    expect(screen.getByRole('button', { name: 'Download GEDCOM' })).toBeDefined()
  })

  it("isn't there for someone outside the tree", async () => {
    renderApp({ path: '/trees/tree-z/download' })
    await pageHeading('Tree not found')
    expect(screen.queryByRole('button', { name: 'Download GEDCOM' })).toBeNull()
  })
})

describe('the page for managing a tree', () => {
  it('shows the owner the rename, import, clear and delete sections, without a download (#193)', async () => {
    renderApp({ path: '/trees/tree-a/manage' })
    await pageHeading('Manage this tree')
    expect(
      screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent),
    ).toEqual(['Tree name', 'Import a GEDCOM file', 'Clear the tree', 'Delete the tree'])
    expect(screen.queryByRole('button', { name: 'Download GEDCOM' })).toBeNull()
    expect(document.title).toBe(`Manage · ${SITE}`)
  })

  it("doesn't show it to a viewer", async () => {
    const { api } = renderApp({ path: '/trees/tree-b/manage' })
    expect(
      await screen.findByText("Only the tree's owner can rename, import, clear or delete it."),
    ).toBeDefined()
    expect(screen.queryByRole('heading', { name: 'Import a GEDCOM file' })).toBeNull()
    expect(api.startImport).not.toHaveBeenCalled()
  })

  it("doesn't show it to someone outside the tree", async () => {
    renderApp({ path: '/trees/tree-z/manage' })
    await pageHeading('Tree not found')
    expect(screen.queryByRole('heading', { name: 'Import a GEDCOM file' })).toBeNull()
  })

  it('loads the tree again once a clear has finished', async () => {
    const { api } = renderApp({
      path: '/trees/tree-a/manage',
      api: treeApi({
        graph: [GRAPH, EMPTY_GRAPH],
        startClear: () => Promise.resolve(clearJobs.running),
        fetchClear: () => Promise.resolve(clearJobs.done),
      }),
    })
    await pageHeading('Manage this tree')
    fireEvent.change(screen.getByLabelText("Type the tree's name, Ash Family, to confirm"), {
      target: { value: 'Ash Family' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Clear the tree' }))
    await waitFor(() => {
      expect(api.fetchGraph).toHaveBeenCalledTimes(2)
    })
  })
})

describe('deleting a tree (#109)', () => {
  const ALSO_OWNED = { treeId: 'tree-c', name: 'Cedar Family', role: 'owner' } as const
  const BEFORE: Me = { userId: 'user-1', trees: [OWNED, VIEWED, ALSO_OWNED] }
  const AFTER: Me = { userId: 'user-1', trees: [ALSO_OWNED] }

  async function deleteAshFamily(api: ReturnType<typeof fakeApi>) {
    const rendered = renderApp({ path: '/trees/tree-a/manage', api })
    await screen.findByRole('heading', { level: 2, name: 'Delete the tree' })
    const section = screen.getByRole('region', { name: 'Delete the tree' })
    fireEvent.change(
      within(section).getByLabelText("Type the tree's name, Ash Family, to confirm"),
      { target: { value: 'Ash Family' } },
    )
    fireEvent.click(within(section).getByRole('button', { name: 'Delete the tree' }))
    return rendered
  }

  it('goes to the list of trees once it is done, saying so, without the tree', async () => {
    const { history } = await deleteAshFamily(
      treeApi({
        me: [BEFORE, AFTER],
        startDeletion: () => Promise.resolve(clearJobs.running),
        fetchDeletion: () => Promise.resolve(clearJobs.done),
      }),
    )
    await pageHeading('Your family trees')
    expect(history.location.pathname).toBe('/')
    expect(screen.getByRole('status').textContent).toBe('Ash Family has been deleted.')
    // One tree left, but the list stays, so the message can be read.
    const list = await screen.findByRole('list', { name: 'Your family trees' })
    await waitFor(() => {
      expect(
        within(list)
          .getAllByRole('listitem')
          .map((item) => item.textContent),
      ).toEqual(['Cedar FamilyOwnerManage'])
    })
  })

  it('offers no deletion of the only tree someone owns', async () => {
    renderApp({ path: '/trees/tree-a/manage' })
    expect(
      await screen.findByText(
        'This is the only tree you own. Create another tree before deleting this one, so you can still create trees.',
      ),
    ).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Delete the tree' })).toBeNull()
  })
})

describe('moving between pages', () => {
  it("puts focus on the new page's heading", async () => {
    renderApp()
    fireEvent.click(await screen.findByRole('link', { name: 'Ash Family' }))
    const heading = await pageHeading('Family tree')
    expect(document.activeElement).toBe(heading)
  })
})

describe('an address that leads nowhere', () => {
  it.each([['/nowhere'], ['/trees/tree-a/nowhere']])('shows a page not found: %s', async (path) => {
    renderApp({ path })
    await pageHeading('Page not found')
    expect(screen.getByRole('link', { name: 'Your trees' }).getAttribute('href')).toBe('/')
    expect(document.title).toBe(`Page not found · ${SITE}`)
  })

  it('shows the signpost (#181)', async () => {
    renderApp({ path: '/nowhere' })
    const heading = await pageHeading('Page not found')
    expect(before(heading, decoration('not-found'))).toBe(true)
  })
})

describe('API errors loading the trees', () => {
  it('asks the user to sign in again when the API says the session has ended', async () => {
    const { auth } = renderApp({ api: treeApi({ me: [new ApiError(401, 'GET /api/me: 401')] }) })
    expect((await screen.findByRole('alert')).textContent).toMatch(/session has ended/)
    fireEvent.click(screen.getByRole('button', { name: 'Sign in again' }))
    expect(auth.signIn).toHaveBeenCalledTimes(1)
  })

  it('offers to try again when the trees fail to load, and loads them', async () => {
    const { api } = renderApp({
      api: treeApi({ me: [new ApiError(500, 'GET /api/me: 500'), ME] }),
    })
    expect((await screen.findByRole('alert')).textContent).toMatch(/couldn't load your trees/)
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Ash Family')).toBeDefined()
    expect(api.fetchMe).toHaveBeenCalledTimes(2)
  })
})

describe('the sign-in callback', () => {
  it('finishes sign-in once, even when React runs start-up twice', async () => {
    const sessionStore = memoryStore({ [LINKING_RETRY_KEY]: 'started' })
    const { auth, history } = renderApp({
      path: '/auth/callback?code=abc&state=xyz',
      auth: fakeAuth(),
      sessionStore,
      strict: true,
    })
    await pageHeading('Your family trees')
    expect(auth.completeSignIn).toHaveBeenCalledTimes(1)
    expect(auth.completeSignIn).toHaveBeenCalledWith(
      `${window.location.origin}/auth/callback?code=abc&state=xyz`,
    )
    expect(history.location.href).toBe('/')
    expect(sessionStore.values.has(LINKING_RETRY_KEY)).toBe(false)
  })

  it('returns to the address the user started from, once', async () => {
    const path = `/trees/tree-a/people/${CHILD}`
    const sessionStore = memoryStore({ [RETURN_PATH_KEY]: path })
    const { history } = renderApp({
      path: '/auth/callback?code=abc&state=xyz',
      auth: fakeAuth(),
      sessionStore,
    })
    await pageHeading('Wren Larkspur')
    expect(history.location.href).toBe(path)
    expect(sessionStore.values.has(RETURN_PATH_KEY)).toBe(false)
  })

  it('goes home instead of to an address on another site', async () => {
    const sessionStore = memoryStore({ [RETURN_PATH_KEY]: '//elsewhere.example/' })
    const { history } = renderApp({
      path: '/auth/callback?code=abc&state=xyz',
      auth: fakeAuth(),
      sessionStore,
    })
    await pageHeading('Your family trees')
    expect(history.location.href).toBe('/')
    expect(sessionStore.values.has(RETURN_PATH_KEY)).toBe(false)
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
      auth: fakeAuth(),
    })
    expect((await screen.findByRole('alert')).textContent).toBe(
      "This email address hasn't been invited.",
    )
    expect(screen.getByRole('button', { name: 'Try again' })).toBeDefined()
  })

  it('never shows text from the address bar that the trigger could not have sent', async () => {
    renderApp({
      path: callbackError('PreSignUp failed with error Call 555-0100 now. '),
      auth: fakeAuth(),
    })
    expect((await screen.findByRole('alert')).textContent).toBe(
      "Sign-in didn't work. Please try again.",
    )
    expect(screen.queryByText(/555-0100/)).toBeNull()
  })

  it('starts sign-in again once after the Google linking error', async () => {
    const sessionStore = memoryStore()
    const { auth } = renderApp({
      path: callbackError('Already found an entry for username Google_123. '),
      auth: fakeAuth(),
      sessionStore,
    })
    await vi.waitFor(() => {
      expect(auth.signIn).toHaveBeenCalledTimes(1)
    })
    expect(sessionStore.values.get(LINKING_RETRY_KEY)).toBe('started')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('shows a friendly message if the linking error happens again', async () => {
    const sessionStore = memoryStore({ [LINKING_RETRY_KEY]: 'started' })
    const { auth } = renderApp({
      path: callbackError('Already found an entry for username Google_123. '),
      auth: fakeAuth(),
      sessionStore,
    })
    expect((await screen.findByRole('alert')).textContent).toMatch(/sign in again/)
    expect(auth.signIn).not.toHaveBeenCalled()
    expect(sessionStore.values.has(LINKING_RETRY_KEY)).toBe(false)
  })

  it('goes home when Cognito sends back neither a code nor an error', async () => {
    const { auth, history } = renderApp({ path: '/auth/callback' })
    await pageHeading('Your family trees')
    expect(history.location.href).toBe('/')
    expect(auth.completeSignIn).not.toHaveBeenCalled()
  })
})
