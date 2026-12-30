import type { Me, TreeGraph, TreeSummary } from '@dendrogeny/domain'
import { createMemoryHistory } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type Api } from '../api.ts'
import { App } from '../App.tsx'
import type { AuthClient } from '../auth/auth-client.ts'
import { createQueryClient } from '../query-client.ts'
import { fakeApi, GRAPH } from '../testing/fake-api.ts'

// Creating a tree from the web app (#109): who is offered it, the form, and where it leads.

beforeEach(() => {
  // The tree view checks for reduced motion.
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

const TOKEN = 'access-token-1'
const NEW_TREE = '55555555-5555-4555-8555-555555555555'
const OWNED: TreeSummary = { treeId: 'tree-a', name: 'Ash Family', role: 'owner' }
const VIEWED: TreeSummary = { treeId: 'tree-b', name: 'Birch Family', role: 'viewer' }
const EMPTY: TreeGraph = { treeVersion: 0, people: [], families: [] }

/** An API for someone in the trees given, whose /api/me includes any tree they create. */
function treesApi(trees: TreeSummary[], overrides: Partial<Api> = {}) {
  const mine = [...trees]
  return fakeApi({
    fetchMe: () => Promise.resolve<Me>({ userId: 'user-1', trees: [...mine] }),
    fetchGraph: (_token, treeId) => Promise.resolve(treeId === NEW_TREE ? EMPTY : GRAPH),
    createTree: (_token, name) => {
      const created: TreeSummary = { treeId: NEW_TREE, name, role: 'owner' }
      mine.push(created)
      return Promise.resolve(created)
    },
    ...overrides,
  })
}

function renderAt(path: string, api: ReturnType<typeof treesApi>) {
  const history = createMemoryHistory({ initialEntries: [path] })
  const auth: AuthClient = {
    getUser: () => Promise.resolve({ email: undefined, accessToken: TOKEN }),
    signIn: () => Promise.resolve(),
    completeSignIn: () => Promise.reject(new Error('unused')),
    signOut: () => Promise.resolve(),
    addPasskeyUrl: () => 'https://auth.example.com/passkeys/add',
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
  return { history }
}

const nameField = () => screen.findByRole('textbox', { name: 'Tree name' })
const typeName = async (value: string) => {
  fireEvent.change(await nameField(), { target: { value } })
}
/** The Tree menu, inside a tree (#172). */
const openMenu = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'Tree' }))
  return screen.getByRole('list', { name: 'Tree' })
}

describe('where it is offered', () => {
  it("is in the Tree menu for someone who owns a tree, even when they're sent straight to it", async () => {
    renderAt('/', treesApi([OWNED]))
    await screen.findByRole('heading', { level: 1, name: 'Family tree' })
    const menu = await openMenu()
    expect(within(menu).getByRole('link', { name: 'Create a tree' }).getAttribute('href')).toBe(
      '/trees/new',
    )
  })

  it('is on the list of trees for an owner', async () => {
    renderAt('/', treesApi([OWNED, VIEWED]))
    await screen.findByRole('heading', { level: 1, name: 'Your family trees' })
    expect((await screen.findByRole('link', { name: 'Create a tree' })).getAttribute('href')).toBe(
      '/trees/new',
    )
  })

  it('has an acorn beside the words, hidden from screen readers (#178)', async () => {
    renderAt('/', treesApi([OWNED, VIEWED]))
    await screen.findByRole('heading', { level: 1, name: 'Your family trees' })
    const onPage = await screen.findByRole('link', { name: 'Create a tree' })
    fireEvent.click(
      within(screen.getByRole('list', { name: 'Your family trees' })).getByRole('link', {
        name: 'Ash Family',
      }),
    )
    const inMenu = within(await openMenu()).getByRole('link', { name: 'Create a tree' })
    for (const link of [onPage, inMenu]) {
      expect(link.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
      expect(link.textContent).toBe('Create a tree')
    }
  })

  it('is offered to no one who owns no tree', async () => {
    renderAt('/', treesApi([VIEWED, { ...VIEWED, treeId: 'tree-c', role: 'editor' }]))
    await screen.findByRole('heading', { level: 1, name: 'Your family trees' })
    expect(screen.queryByRole('link', { name: 'Create a tree' })).toBeNull()
    const [birch] = await screen.findAllByRole('link', { name: 'Birch Family' })
    fireEvent.click(birch as HTMLElement)
    const menu = await openMenu()
    expect(within(menu).queryByRole('link', { name: 'Create a tree' })).toBeNull()
  })
})

describe('the page', () => {
  it('asks for a name, with a title and a way back', async () => {
    renderAt('/trees/new', treesApi([OWNED]))
    expect(await screen.findByRole('heading', { level: 1, name: 'Create a tree' })).toBeDefined()
    await waitFor(() => {
      expect(document.title).toBe('Create a tree · Example Family Tree')
    })
    expect(await nameField()).toBeDefined()
    expect(screen.getByRole('button', { name: 'Create tree' })).toBeDefined()
    expect(screen.getByRole('link', { name: 'Cancel' }).getAttribute('href')).toBe('/')
  })

  it("tells someone who owns no tree that they can't, without a form", async () => {
    renderAt('/trees/new', treesApi([VIEWED]))
    expect(await screen.findByText('Only tree owners can create trees.')).toBeDefined()
    expect(screen.queryByRole('textbox', { name: 'Tree name' })).toBeNull()
  })

  it.each([
    ['a blank name', '   ', 'Give the tree a name.'],
    ['a name over 100 characters', 'x'.repeat(101), 'Keep the name to 100 characters or fewer.'],
    [
      'a name with a web address (#144)',
      'Smith tree: see smith-family.example',
      "Tree names can't contain web addresses.",
    ],
  ])(
    'refuses %s next to the field, which takes focus, without creating',
    async (_, name, message) => {
      const api = treesApi([OWNED])
      renderAt('/trees/new', api)
      await typeName(name)
      fireEvent.click(screen.getByRole('button', { name: 'Create tree' }))

      const field = await nameField()
      await waitFor(() => {
        expect(document.activeElement).toBe(field)
      })
      expect(field.getAttribute('aria-invalid')).toBe('true')
      const describedBy = (field.getAttribute('aria-describedby') ?? '').split(' ')
      expect(describedBy.map((id) => document.getElementById(id)?.textContent)).toContain(message)
      expect(api.createTree).not.toHaveBeenCalled()
    },
  )

  it('creates the tree, trimming the name, and opens it, empty, ready for the first person', async () => {
    const api = treesApi([OWNED])
    const { history } = renderAt('/trees/new', api)
    await typeName('  Scenario tree ')
    fireEvent.click(screen.getByRole('button', { name: 'Create tree' }))

    expect(await screen.findByText('This tree is empty.')).toBeDefined()
    expect(api.createTree).toHaveBeenCalledWith(TOKEN, 'Scenario tree')
    expect(history.location.pathname).toBe(`/trees/${NEW_TREE}`)
    expect(screen.getByRole('link', { name: 'Add the first person' })).toBeDefined()
    expect(
      within(screen.getByRole('banner')).getByRole('link', { name: 'Scenario tree' }),
    ).toBeDefined()
  })

  it.each([
    [
      'the limit on trees',
      new ApiError(409, 'limit', 'tree_limit'),
      'You already own 20 trees, the most anyone can. Delete one to make room.',
    ],
    ['a refusal', new ApiError(403, 'refused', 'forbidden'), 'Only tree owners can create trees.'],
    [
      'an ended session',
      new ApiError(401, 'ended'),
      'Your session has ended. Please sign in again.',
    ],
    ['anything else', new Error('down'), "We couldn't create the tree. Please try again."],
  ])('explains %s, keeping the name typed', async (_, error, message) => {
    renderAt('/trees/new', treesApi([OWNED], { createTree: () => Promise.reject(error) }))
    await typeName('Scenario tree')
    fireEvent.click(screen.getByRole('button', { name: 'Create tree' }))
    expect((await screen.findByRole('alert')).textContent).toBe(message)
    expect(((await nameField()) as HTMLInputElement).value).toBe('Scenario tree')
  })
})
