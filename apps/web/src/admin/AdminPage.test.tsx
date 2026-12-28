import type { Me } from '@dendrogeny/domain'
import { createMemoryHistory } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App.tsx'
import type { AuthClient } from '../auth/auth-client.ts'
import { createQueryClient } from '../query-client.ts'
import { fakeApi, GRAPH } from '../testing/fake-api.ts'

// The system admin in the web app (ADR 0012, #122, #125): an Admin link in the menu, and the
// admin area it leads to, which no one else can find. Made-up trees.

beforeEach(() => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: query.includes('reduce'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const ASH = { treeId: 'tree-a', name: 'Ash Family', role: 'owner' } as const
const ADMIN: Me = { userId: 'admin-1', trees: [], admin: true }
const OWNER: Me = { userId: 'user-1', trees: [ASH] }

function renderAt(path: string, me: Me) {
  const history = createMemoryHistory({ initialEntries: [path] })
  const api = fakeApi({
    fetchMe: () => Promise.resolve(me),
    fetchGraph: () => Promise.resolve(GRAPH),
  })
  const auth = {
    getUser: vi.fn<AuthClient['getUser']>(() =>
      Promise.resolve({ email: undefined, accessToken: 'access-token-1' }),
    ),
    signIn: vi.fn<AuthClient['signIn']>(() => Promise.resolve()),
    completeSignIn: vi.fn<AuthClient['completeSignIn']>(() => Promise.reject(new Error('unused'))),
    signOut: vi.fn<AuthClient['signOut']>(() => Promise.resolve()),
    addPasskeyUrl: vi.fn<AuthClient['addPasskeyUrl']>(() => 'https://auth.example.com/passkeys'),
  }
  render(
    <App
      siteName="Example Family Tree"
      contactEmail="privacy@example.com"
      auth={auth}
      api={api}
      history={history}
      queryClient={createQueryClient({ retry: false })}
    />,
  )
  return { history, api }
}

/** Opens the menu once the page shows `ready`, a link that needs /api/me to have loaded. */
async function openMenu(ready: string) {
  await screen.findByRole('link', { name: ready })
  const [button] = screen.getAllByRole('button', { name: 'Menu' })
  if (!button) throw new Error('No menu button')
  fireEvent.click(button)
  return screen.getByRole('navigation', { name: 'Menu' })
}

describe('the menu', () => {
  it('links the admin to the Admin page', async () => {
    const { history } = renderAt('/', ADMIN)
    fireEvent.click(within(await openMenu('Admin page')).getByRole('link', { name: 'Admin' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Admin' })).toBeDefined()
    expect(history.location.pathname).toBe('/admin')
  })

  it('offers no Admin link to anyone else, even an owner', async () => {
    // With one tree, the owner goes straight to it.
    renderAt('/', OWNER)
    expect(within(await openMenu('Ash Family')).queryByRole('link', { name: 'Admin' })).toBeNull()
  })
})

describe('the list of trees', () => {
  it('tells an admin in no tree that they are not a member of any, and where the Admin page is', async () => {
    renderAt('/', ADMIN)
    expect(
      await screen.findByText(
        "You're the site's admin, and not a member of any tree. You can't see a tree's family details unless you're a member of it.",
      ),
    ).toBeDefined()
    expect(screen.getByRole('link', { name: 'Admin page' }).getAttribute('href')).toBe('/admin')
  })
})

describe('the Admin page (#125)', () => {
  it('says what the admin can and cannot see, and leads to users, trees and a new tree', async () => {
    renderAt('/admin', ADMIN)
    expect(await screen.findByRole('heading', { level: 1, name: 'Admin' })).toBeDefined()
    expect(
      await screen.findByText(
        "You look after the site's accounts and trees. You can't see a tree's family details unless you're a member of it.",
      ),
    ).toBeDefined()
    expect(screen.getByRole('link', { name: 'Users' }).getAttribute('href')).toBe('/admin/users')
    expect(screen.getByRole('link', { name: 'Trees' }).getAttribute('href')).toBe('/admin/trees')
    expect(screen.getByRole('link', { name: 'Create a tree' }).getAttribute('href')).toBe(
      '/admin/trees/new',
    )
    expect(document.title).toBe('Admin · Example Family Tree')
  })

  it.each([
    '/admin',
    '/admin/users',
    '/admin/users/user-2',
    '/admin/trees',
    '/admin/trees/tree-a',
    '/admin/trees/new',
  ])('shows anyone else "Page not found" at %s, without asking the admin API', async (path) => {
    const { api } = renderAt(path, OWNER)
    expect(await screen.findByRole('heading', { level: 1, name: 'Page not found' })).toBeDefined()
    expect(screen.queryByText(/You look after the site/)).toBeNull()
    expect(document.title).toBe('Page not found · Example Family Tree')
    for (const call of [
      api.fetchAdminUsers,
      api.fetchAdminUser,
      api.fetchAdminTrees,
      api.fetchAdminTree,
      api.fetchUserDeletion,
    ]) {
      expect(call).not.toHaveBeenCalled()
    }
  })
})
