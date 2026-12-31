import type { Me, TreeSummary } from '@dendrogeny/domain'
import { createMemoryHistory } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type Api } from '../api.ts'
import { App } from '../App.tsx'
import type { AuthClient } from '../auth/auth-client.ts'
import { createQueryClient } from '../query-client.ts'
import { fakeApi, GRAPH } from '../testing/fake-api.ts'

// Renaming a tree from the owner page (#120), in the whole app.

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
const TREE = 'tree-a'
const MANAGE = `/trees/${TREE}/manage`
const OWNED: TreeSummary = { treeId: TREE, name: 'Ash Family', role: 'owner' }
const VIEWED: TreeSummary = { treeId: 'tree-b', name: 'Birch Family', role: 'viewer' }

/** An API whose /api/me gives the tree its new name once renamed. */
function renameApi(overrides: Partial<Api> = {}) {
  let name = OWNED.name
  return fakeApi({
    fetchMe: () => Promise.resolve<Me>({ userId: 'user-1', trees: [{ ...OWNED, name }, VIEWED] }),
    fetchGraph: () => Promise.resolve(GRAPH),
    renameTree: (_token, treeId, newName) => {
      name = newName
      return Promise.resolve({ treeId, name })
    },
    ...overrides,
  })
}

function renderAt(path: string, api: ReturnType<typeof fakeApi>) {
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

const section = () => screen.findByRole('region', { name: 'Tree name' })

async function typeName(name: string) {
  const field = within(await section()).getByLabelText<HTMLInputElement>('Name')
  fireEvent.change(field, { target: { value: name } })
  return field
}

const save = async () => {
  fireEvent.click(within(await section()).getByRole('button', { name: 'Save' }))
}

describe("renaming the tree on the owner's page", () => {
  it('starts with the current name, and saves only a changed one', async () => {
    renderAt(MANAGE, renameApi())
    const field = within(await section()).getByLabelText<HTMLInputElement>('Name')
    expect(field.value).toBe('Ash Family')
    const button = within(await section()).getByRole<HTMLButtonElement>('button', {
      name: 'Save',
    })
    expect(button.disabled).toBe(true)
    await typeName('Ash Family ')
    expect(button.disabled).toBe(true)
    await typeName('Quince family')
    expect(button.disabled).toBe(false)
  })

  it('saves the name, trimmed, in one request, and the header shows it', async () => {
    const api = renameApi()
    renderAt(MANAGE, api)
    await typeName('  Quince family ')
    await save()

    expect(await screen.findByText('Renamed to Quince family.')).toBeDefined()
    expect(api.renameTree).toHaveBeenCalledExactlyOnceWith(TOKEN, TREE, 'Quince family')
    const header = screen.getByRole('banner')
    await waitFor(() => {
      expect(within(header).getByRole('link', { name: 'Quince family' })).toBeDefined()
    })
  })

  it('shows the new name in the list of trees', async () => {
    renderAt(MANAGE, renameApi())
    await typeName('Quince family')
    await save()
    await screen.findByText('Renamed to Quince family.')

    fireEvent.click(screen.getByRole('button', { name: 'Tree' }))
    fireEvent.click(screen.getByRole('link', { name: 'Your trees' }))
    const list = await screen.findByRole('list', { name: 'Your family trees' })
    expect(within(list).getByRole('link', { name: 'Quince family' })).toBeDefined()
    expect(within(list).queryByRole('link', { name: 'Ash Family' })).toBeNull()
  })

  it.each([
    ['a blank name', '   ', 'Give the tree a name.'],
    ['a name that is too long', 'x'.repeat(101), 'Keep the name to 100 characters or fewer.'],
    [
      'a name with a web address (#144)',
      'Verify at www.example',
      "Tree names can't contain web addresses.",
    ],
  ])('shows %s next to the field, without saving', async (_case, name, message) => {
    const api = renameApi()
    renderAt(MANAGE, api)
    const field = await typeName(name)
    await save()

    await waitFor(() => {
      expect(field.getAttribute('aria-invalid')).toBe('true')
    })
    expect(document.getElementById(field.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
      message,
    )
    expect(api.renameTree).not.toHaveBeenCalled()
  })

  it.each([
    [
      'an import',
      new ApiError(409, 'busy', 'import_in_progress'),
      'An import is running. Wait for it to finish, then rename the tree.',
    ],
    [
      'a clear',
      new ApiError(409, 'busy', 'clear_in_progress'),
      'The tree is being cleared. Wait for it to finish, then rename it.',
    ],
    [
      'a clone still being copied (#219)',
      new ApiError(409, 'busy', 'clone_in_progress'),
      'The tree is still being copied. Wait for it to finish, then rename it.',
    ],
    [
      'an owner no longer',
      new ApiError(403, 'no', 'forbidden'),
      "You're no longer an owner of this tree.",
    ],
    [
      'an ended session',
      new ApiError(401, 'expired'),
      'Your session has ended. Please sign in again.',
    ],
    [
      'anything else',
      new ApiError(500, 'down', 'internal_error'),
      "We couldn't rename the tree. Please try again.",
    ],
  ])('explains %s', async (_case, error, message) => {
    renderAt(MANAGE, renameApi({ renameTree: () => Promise.reject(error) }))
    await typeName('Quince family')
    await save()
    expect((await within(await section()).findByRole('alert')).textContent).toBe(message)
  })
})
