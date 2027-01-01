import type { Me, TreeSummary } from '@dendrogeny/domain'
import { createMemoryHistory } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App.tsx'
import type { AuthClient } from '../auth/auth-client.ts'
import { createQueryClient } from '../query-client.ts'
import { fakeApi, GRAPH } from '../testing/fake-api.ts'
import { stubBrowser } from '../testing/render-app.tsx'

// The header's menus (#172): a profile button with your initials, a Tree menu inside a tree,
// and an Admin menu for the site's admin, whose links also sit in the profile menu on a phone.
// Made-up trees and people.

beforeEach(stubBrowser)

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const EMAIL = 'hazel@example.com'
const PASSKEY_URL = 'https://auth.example.com/passkeys'
const ASH: TreeSummary = { treeId: 'tree-a', name: 'Ash Family', role: 'owner' }
const BIRCH: TreeSummary = { treeId: 'tree-b', name: 'Birch Family', role: 'viewer' }
const CEDAR: TreeSummary = { treeId: 'tree-c', name: 'Cedar Family', role: 'owner' }

function meWith(trees: TreeSummary[], extra: Partial<Me> = {}): Me {
  return { userId: 'user-1', trees, ...extra }
}

/** Signed in with EMAIL, unless `options` gives another email or none at all. */
function renderAt(path: string, me: Me, options: { email?: string } = {}) {
  const email = 'email' in options ? options.email : EMAIL
  const history = createMemoryHistory({ initialEntries: [path] })
  const api = fakeApi({
    fetchMe: () => Promise.resolve(me),
    fetchGraph: () => Promise.resolve(GRAPH),
    fetchMembers: () => Promise.resolve([]),
  })
  const auth = {
    getUser: vi.fn<AuthClient['getUser']>(() => Promise.resolve({ email, accessToken: 'token' })),
    signIn: vi.fn<AuthClient['signIn']>(() => Promise.resolve()),
    completeSignIn: vi.fn<AuthClient['completeSignIn']>(() => Promise.reject(new Error('unused'))),
    signOut: vi.fn<AuthClient['signOut']>(() => Promise.resolve()),
    addPasskeyUrl: vi.fn<AuthClient['addPasskeyUrl']>(() => PASSKEY_URL),
  }
  render(
    <App
      siteName="Example Family Tree"
      contactEmail="privacy@example.com"
      creatorName="Avery Example"
      auth={auth}
      api={api}
      history={history}
      queryClient={createQueryClient({ retry: false })}
    />,
  )
  return { history, auth }
}

/**
 * Renders the page and waits for its heading: someone in one tree goes straight to it, as the
 * list of trees does. The list's heading shows before /api/me loads, so wait for what the
 * header takes from that, such as the Admin button.
 */
async function renderPage(path: string, me: Me, options: { email?: string } = {}) {
  const rendered = renderAt(path, me, options)
  const inTree = path.startsWith('/trees/') || me.trees.length === 1
  await screen.findByRole('heading', {
    level: 1,
    name: inTree ? 'Family tree' : 'Your family trees',
  })
  return rendered
}

const banner = () => screen.getByRole('banner')
/** The profile button, once the page has drawn its header. */
const profileButton = () => screen.findByRole('button', { name: 'Your account' })
const treeButton = () => screen.queryByRole('button', { name: 'Tree' })
const adminButton = () => screen.queryByRole('button', { name: 'Admin' })
/** The Admin button, once /api/me says who the admin is. */
const findAdminButton = () => screen.findByRole('button', { name: 'Admin' })
const list = (name: string) => screen.queryByRole('list', { name })

/** Each item's text, in order; an item holding a group gives the group's name. */
function itemsOf(menu: HTMLElement | null): string[] {
  if (!menu) throw new Error('The menu is not open')
  return Array.from(menu.children, (item) => {
    const group = item.querySelector('ul')
    return group ? `[${group.getAttribute('aria-label') ?? ''}]` : item.textContent
  })
}

async function openProfile() {
  fireEvent.click(await profileButton())
  return list('Your account')
}

async function openTree() {
  // Inside a tree, once its own header has replaced the one shown while it loads.
  fireEvent.click(await screen.findByRole('button', { name: 'Tree' }))
  return list('Tree')
}

describe('the profile button', () => {
  it("shows the display name's initials, and screen readers hear Your account", async () => {
    await renderPage('/', meWith([ASH], { name: 'Rowan Quince' }))
    const button = await profileButton()
    await waitFor(() => {
      expect(button.querySelector('[aria-hidden="true"]')?.textContent).toBe('RQ')
    })
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(button.hasAttribute('aria-label')).toBe(false)
  })

  it("shows the email's first letter until a name is set", async () => {
    await renderPage('/', meWith([ASH]))
    const button = await profileButton()
    await waitFor(() => {
      expect(button.querySelector('[aria-hidden="true"]')?.textContent).toBe('H')
    })
  })

  it('shows a person when there is neither', async () => {
    await renderPage('/', meWith([ASH]), { email: undefined })
    const button = await profileButton()
    expect(button.querySelector('svg[aria-hidden="true"]')).not.toBeNull()
  })

  it('opens Signed in as, Your account, Add a passkey, Help, About and Sign out', async () => {
    await renderPage('/', meWith([ASH], { name: 'Rowan Quince' }))
    const menu = await openProfile()
    expect(itemsOf(menu)).toEqual([
      'Signed in as Rowan Quince',
      'Your account',
      'Add a passkey',
      'Help',
      'About',
      'Sign out',
    ])
    const inMenu = within(menu as HTMLElement)
    expect(inMenu.getByRole('link', { name: 'Your account' }).getAttribute('href')).toBe('/account')
    expect(inMenu.getByRole('link', { name: 'Add a passkey' }).getAttribute('href')).toBe(
      PASSKEY_URL,
    )
    expect(inMenu.getByRole('link', { name: 'Help' }).getAttribute('href')).toBe('/help')
    expect(inMenu.getByRole('link', { name: 'About' }).getAttribute('href')).toBe('/about')
    expect(inMenu.getByRole('button', { name: 'Sign out' })).toBeDefined()
  })

  it('says who is signed in by email until a name is set', async () => {
    await renderPage('/', meWith([ASH]))
    expect(itemsOf(await openProfile())[0]).toBe(`Signed in as ${EMAIL}`)
  })

  it('signs out', async () => {
    const { auth } = await renderPage('/', meWith([ASH]))
    fireEvent.click(
      within((await openProfile()) as HTMLElement).getByRole('button', { name: 'Sign out' }),
    )
    await waitFor(() => {
      expect(auth.signOut).toHaveBeenCalledTimes(1)
    })
  })

  it('is at the right of the header, after the other menus', async () => {
    await renderPage(`/trees/${ASH.treeId}`, meWith([ASH], { admin: true }))
    const profile = await profileButton()
    const buttons = within(banner()).getAllByRole('button')
    expect(buttons.at(-1)).toBe(profile)
  })
})

describe('the Tree menu', () => {
  it('is only inside a tree: the list of trees has none', async () => {
    await renderPage('/', meWith([ASH, BIRCH]))
    await screen.findByRole('link', { name: ASH.name })
    expect(treeButton()).toBeNull()
  })

  it('gives an owner with several trees every item', async () => {
    await renderPage(`/trees/${ASH.treeId}`, meWith([ASH, BIRCH]))
    const menu = await openTree()
    expect(itemsOf(menu)).toEqual([
      'Your trees',
      'Manage this tree',
      'Members',
      'Photos and documents',
      'Recent changes',
      'Possible duplicates',
      'Download as GEDCOM',
      'Clone this tree',
      'Create a tree',
      'Leave this tree',
    ])
    const inMenu = within(menu as HTMLElement)
    expect(inMenu.getByRole('link', { name: 'Your trees' }).getAttribute('href')).toBe('/')
    expect(inMenu.getByRole('link', { name: 'Manage this tree' }).getAttribute('href')).toBe(
      `/trees/${ASH.treeId}/manage`,
    )
    expect(inMenu.getByRole('link', { name: 'Members' }).getAttribute('href')).toBe(
      `/trees/${ASH.treeId}/members`,
    )
    expect(inMenu.getByRole('link', { name: 'Recent changes' }).getAttribute('href')).toBe(
      `/trees/${ASH.treeId}/history`,
    )
    expect(inMenu.getByRole('link', { name: 'Possible duplicates' }).getAttribute('href')).toBe(
      `/trees/${ASH.treeId}/duplicates`,
    )
    expect(inMenu.getByRole('link', { name: 'Download as GEDCOM' }).getAttribute('href')).toBe(
      `/trees/${ASH.treeId}/download`,
    )
    expect(inMenu.getByRole('link', { name: 'Clone this tree' }).getAttribute('href')).toBe(
      `/trees/${ASH.treeId}/clone`,
    )
    expect(inMenu.getByRole('link', { name: 'Create a tree' }).getAttribute('href')).toBe(
      '/trees/new',
    )
  })

  it('gives a viewer in one tree Photos and documents, Recent changes, Download as GEDCOM and Leave this tree (#193, #197)', async () => {
    await renderPage(`/trees/${BIRCH.treeId}`, meWith([BIRCH]))
    const menu = await openTree()
    expect(itemsOf(menu)).toEqual([
      'Photos and documents',
      'Recent changes',
      'Download as GEDCOM',
      'Leave this tree',
    ])
    expect(
      within(menu as HTMLElement)
        .getByRole('link', { name: 'Download as GEDCOM' })
        .getAttribute('href'),
    ).toBe(`/trees/${BIRCH.treeId}/download`)
  })

  it('gives an editor Possible duplicates (#201)', async () => {
    const tree = { ...BIRCH, role: 'editor' as const }
    await renderPage(`/trees/${BIRCH.treeId}`, meWith([tree]))
    expect(itemsOf(await openTree())).toEqual([
      'Photos and documents',
      'Recent changes',
      'Possible duplicates',
      'Download as GEDCOM',
      'Leave this tree',
    ])
  })

  it('offers a viewer Clone this tree and Create a tree when they own another tree (#219)', async () => {
    await renderPage(`/trees/${BIRCH.treeId}`, meWith([BIRCH, CEDAR]))
    expect(itemsOf(await openTree())).toEqual([
      'Your trees',
      'Photos and documents',
      'Recent changes',
      'Download as GEDCOM',
      'Clone this tree',
      'Create a tree',
      'Leave this tree',
    ])
  })

  it('opens Leave this tree, and gives focus back to Tree when it closes', async () => {
    await renderPage(`/trees/${BIRCH.treeId}`, meWith([BIRCH, CEDAR]))
    fireEvent.click(
      within((await openTree()) as HTMLElement).getByRole('button', { name: 'Leave this tree' }),
    )
    expect(list('Tree')).toBeNull()
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    expect(document.activeElement).toBe(treeButton())
  })

  it('leaves the account items to the profile menu', async () => {
    await renderPage(`/trees/${ASH.treeId}`, meWith([ASH, BIRCH]))
    const menu = await openTree()
    for (const name of ['Your account', 'Add a passkey', 'Help', 'About']) {
      expect(within(menu as HTMLElement).queryByRole('link', { name })).toBeNull()
    }
  })
})

describe('the Admin menu', () => {
  const ADMIN_LINKS = [
    ['Users', '/admin/users'],
    ['Trees', '/admin/trees'],
    ['Create a tree for someone', '/admin/trees/new'],
  ] as const

  it('gives the admin Users, Trees and Create a tree for someone', async () => {
    await renderPage('/', meWith([], { admin: true }))
    fireEvent.click(await findAdminButton())
    const menu = list('Admin')
    expect(itemsOf(menu)).toEqual(ADMIN_LINKS.map(([name]) => name))
    for (const [name, href] of ADMIN_LINKS) {
      expect(
        within(menu as HTMLElement)
          .getByRole('link', { name })
          .getAttribute('href'),
      ).toBe(href)
    }
  })

  it('is shown from a small screen up; on a phone its links are a group in the profile menu', async () => {
    await renderPage('/', meWith([], { admin: true }))
    expect((await findAdminButton()).closest('[data-from-small]')).not.toBeNull()
    const menu = await openProfile()
    expect(itemsOf(menu)).toEqual([
      `Signed in as ${EMAIL}`,
      '[Admin]',
      'Your account',
      'Add a passkey',
      'Help',
      'About',
      'Sign out',
    ])
    const group = within(menu as HTMLElement).getByRole('list', { name: 'Admin' })
    expect(group.closest('[data-phone-only]')).not.toBeNull()
    expect(
      within(group)
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual(ADMIN_LINKS.map(([name, href]) => [name, href]))
  })

  it('is for the admin only, even for an owner', async () => {
    await renderPage(`/trees/${ASH.treeId}`, meWith([ASH]))
    expect(itemsOf(await openProfile())).not.toContain('[Admin]')
    expect(adminButton()).toBeNull()
  })
})

describe('the menus together', () => {
  it('closes one when another opens', async () => {
    await renderPage(`/trees/${ASH.treeId}`, meWith([ASH], { admin: true }))
    await openTree()
    const profile = await profileButton()
    fireEvent.pointerDown(profile)
    fireEvent.click(profile)
    expect(list('Tree')).toBeNull()
    expect(list('Your account')).not.toBeNull()
    const admin = adminButton()
    if (!admin) throw new Error('No Admin button')
    fireEvent.pointerDown(admin)
    fireEvent.click(admin)
    expect(list('Your account')).toBeNull()
    expect(list('Admin')).not.toBeNull()
  })

  it('closes on Escape, giving focus back to the button', async () => {
    await renderPage(`/trees/${ASH.treeId}`, meWith([ASH]))
    const menu = await openProfile()
    fireEvent.keyDown(menu as HTMLElement, { key: 'Escape' })
    expect(list('Your account')).toBeNull()
    expect(document.activeElement).toBe(await profileButton())
  })

  it('closes on a click outside', async () => {
    await renderPage(`/trees/${ASH.treeId}`, meWith([ASH]))
    await openTree()
    fireEvent.pointerDown(document.body)
    expect(list('Tree')).toBeNull()
  })
})

describe('/admin', () => {
  it('opens Users for the admin: there is no admin home page', async () => {
    const { history } = renderAt('/admin', meWith([], { admin: true }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Users' })).toBeDefined()
    expect(history.location.pathname).toBe('/admin/users')
  })

  it('is not found by anyone else', async () => {
    renderAt('/admin', meWith([ASH]))
    expect(await screen.findByRole('heading', { level: 1, name: 'Page not found' })).toBeDefined()
  })
})
