import type { AccountDeletionPlan, Me, TreeSummary } from '@dendrogeny/domain'
import { createMemoryHistory } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type Api } from '../api.ts'
import { App } from '../App.tsx'
import type { AuthClient } from '../auth/auth-client.ts'
import { createQueryClient } from '../query-client.ts'
import { fakeApi, GRAPH, inTurn, pending } from '../testing/fake-api.ts'

// The account page and deleting your own account (#121), in the whole app. Made-up trees.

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
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false
    this.dispatchEvent(new Event('close'))
  }
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const TOKEN = 'access-token-1'
const EMAIL = 'hazel@example.com'
const ACCOUNT_PAGE = '/account'

const ASH: TreeSummary = { treeId: 'tree-a', name: 'Ash Family', role: 'viewer' }
const BIRCH: TreeSummary = { treeId: 'tree-b', name: 'Birch Family', role: 'owner' }
const HAZEL: TreeSummary = { treeId: 'tree-h', name: 'Hazel family', role: 'owner' }
const ROWAN: TreeSummary = { treeId: 'tree-r', name: 'Rowan family', role: 'owner' }

/** In Ash Family as a viewer, and the only member of Hazel family and Rowan family. */
const PLAN: AccountDeletionPlan = {
  treesToLeave: [ASH.treeId],
  treesToDelete: [HAZEL.treeId, ROWAN.treeId],
  lastOwnerOf: [],
}

function accountApi({
  trees = [ASH, HAZEL, ROWAN],
  plans = [PLAN],
  name,
  ...overrides
}: {
  trees?: TreeSummary[]
  plans?: (AccountDeletionPlan | Error)[]
  name?: string
} & Partial<Api> = {}) {
  return fakeApi({
    fetchMe: () =>
      Promise.resolve<Me>({ userId: 'user-1', trees, ...(name !== undefined && { name }) }),
    fetchGraph: () => Promise.resolve(GRAPH),
    fetchAccountDeletion: inTurn(...plans),
    deleteAccount: () => Promise.resolve(),
    ...overrides,
  })
}

function renderAt(path: string, api: ReturnType<typeof fakeApi>) {
  const history = createMemoryHistory({ initialEntries: [path] })
  const auth = {
    getUser: vi.fn<AuthClient['getUser']>(() =>
      Promise.resolve({ email: EMAIL, accessToken: TOKEN }),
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
      creatorName="Avery Example"
      auth={auth}
      api={api}
      history={history}
      queryClient={createQueryClient({ retry: false })}
    />,
  )
  return { history, auth }
}

const pageHeading = () => screen.findByRole('heading', { level: 1, name: 'Your account' })

async function openDialog() {
  fireEvent.click(await screen.findByRole('button', { name: 'Delete my account' }))
  return screen.findByRole('dialog', { name: 'Delete your account?' })
}

function typeName(dialog: HTMLElement, tree: TreeSummary, value: string) {
  fireEvent.change(within(dialog).getByLabelText(`Type ${tree.name} to delete it`), {
    target: { value },
  })
}

const confirmButton = (dialog: HTMLElement) =>
  within(dialog).getByRole('button', { name: 'Delete my account' })

describe('the menu', () => {
  it.each([
    ['the list of trees', '/'],
    ['a tree', `/trees/${ASH.treeId}`],
  ])('links to Your account from %s', async (_where, path) => {
    const { history } = renderAt(path, accountApi())
    // The page's own header, once it has loaded.
    await screen.findByRole('link', { name: path === '/' ? 'Example Family Tree' : 'Ash Family' })
    fireEvent.click(screen.getByRole('button', { name: 'Your account' }))
    const menu = screen.getByRole('list', { name: 'Your account' })
    fireEvent.click(within(menu).getByRole('link', { name: 'Your account' }))
    expect(await pageHeading()).toBeDefined()
    expect(history.location.pathname).toBe(ACCOUNT_PAGE)
  })
})

describe('the account page', () => {
  it('shows who is signed in, and what deleting the account does', async () => {
    renderAt(ACCOUNT_PAGE, accountApi())
    await pageHeading()
    expect(screen.getByText(`Signed in as ${EMAIL}`)).toBeDefined()
    expect(screen.getByRole('heading', { level: 2, name: 'Delete my account' })).toBeDefined()
    expect(
      screen.getByText(
        "Deleting your account takes you out of every tree and signs you out. It can't be undone, but an owner can invite you again.",
      ),
    ).toBeDefined()
    expect(document.title).toBe('Your account · Example Family Tree')
  })

  it("says so when it can't check what deleting would do, and tries again", async () => {
    const api = accountApi({ plans: [new ApiError(500, 'down'), PLAN] })
    renderAt(ACCOUNT_PAGE, api)
    expect((await screen.findByRole('alert')).textContent).toContain(
      "We couldn't check your trees. Please try again.",
    )
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('button', { name: 'Delete my account' })).toBeDefined()
  })

  it("tells an admin their account can't be deleted here, offering nothing to press (#143)", async () => {
    const api = accountApi({ plans: [new ApiError(409, 'admin', 'admin_account')] })
    renderAt(ACCOUNT_PAGE, api)
    expect(
      await screen.findByText(
        "An admin's account can't be deleted here. Stop being an admin first, with pnpm admin --remove.",
      ),
    ).toBeDefined()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Delete my account' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('says it is checking while the plan loads', async () => {
    renderAt(ACCOUNT_PAGE, accountApi({ fetchAccountDeletion: () => pending() }))
    expect((await screen.findByText('Checking your trees…')).getAttribute('role')).toBe('status')
  })

  it('tells the last owner of a tree with other members what to do first, linking to it', async () => {
    const api = accountApi({
      trees: [BIRCH, HAZEL],
      plans: [{ treesToLeave: [], treesToDelete: [HAZEL.treeId], lastOwnerOf: [BIRCH.treeId] }],
    })
    const { history } = renderAt(ACCOUNT_PAGE, api)
    expect(
      await screen.findByText(
        "You're the only owner of a tree that has other members. Make someone else an owner, or remove the other members, before you delete your account.",
      ),
    ).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Delete my account' })).toBeNull()
    const list = screen.getByRole('list', { name: 'Trees you need to hand over' })
    fireEvent.click(within(list).getByRole('link', { name: 'Members of Birch Family' }))
    await waitFor(() => {
      expect(history.location.pathname).toBe(`/trees/${BIRCH.treeId}/members`)
    })
  })
})

describe('your name (#171)', () => {
  const nameField = () => screen.findByRole<HTMLInputElement>('textbox', { name: 'Your name' })
  const save = () => screen.getByRole('button', { name: 'Save your name' })

  function type(field: HTMLInputElement, value: string) {
    fireEvent.change(field, { target: { value } })
  }

  it('has a field holding the name already set, with Save off until it changes', async () => {
    renderAt(ACCOUNT_PAGE, accountApi({ name: 'Hazel Brightwater' }))
    const field = await nameField()
    expect(screen.getByRole('heading', { level: 2, name: 'Your name' })).toBeDefined()
    expect(field.value).toBe('Hazel Brightwater')
    expect(field.getAttribute('autocomplete')).toBe('name')
    expect(save().hasAttribute('disabled')).toBe(true)
    type(field, 'Hazel B.')
    expect(save().hasAttribute('disabled')).toBe(false)
  })

  it('is empty when no name is set, and says what the name is for', async () => {
    renderAt(ACCOUNT_PAGE, accountApi())
    const field = await nameField()
    expect(field.value).toBe('')
    const hint = document.getElementById(field.getAttribute('aria-describedby') ?? '')
    expect(hint?.textContent).toBe(
      'The name the site shows for you. Members of your trees see it in their history. Leave it empty to have none.',
    )
  })

  it('saves the name, then shows it as stored and says so', async () => {
    const api = accountApi({
      setDisplayName: () => Promise.resolve({ name: 'Hazel Brightwater' }),
    })
    renderAt(ACCOUNT_PAGE, api)
    const field = await nameField()
    type(field, '  Hazel Brightwater ')
    fireEvent.click(save())
    await waitFor(() => {
      expect(api.setDisplayName).toHaveBeenCalledWith(TOKEN, '  Hazel Brightwater ')
    })
    expect(
      (await screen.findByText('Your name is saved.')).closest('[role="status"]'),
    ).not.toBeNull()
    expect(field.value).toBe('Hazel Brightwater')
    expect(save().hasAttribute('disabled')).toBe(true)
  })

  it('clears the name when the field is emptied', async () => {
    const api = accountApi({
      name: 'Hazel Brightwater',
      setDisplayName: () => Promise.resolve({ name: null }),
    })
    renderAt(ACCOUNT_PAGE, api)
    type(await nameField(), '')
    fireEvent.click(save())
    await waitFor(() => {
      expect(api.setDisplayName).toHaveBeenCalledWith(TOKEN, '')
    })
    expect(
      (await screen.findByText('Your name is cleared.')).closest('[role="status"]'),
    ).not.toBeNull()
  })

  it('refuses a name over 80 characters before sending it, moving focus to the field', async () => {
    const api = accountApi()
    renderAt(ACCOUNT_PAGE, api)
    const field = await nameField()
    type(field, 'a'.repeat(81))
    fireEvent.click(save())
    const error = await screen.findByText('Use 80 characters or fewer.')
    expect(field.getAttribute('aria-invalid')).toBe('true')
    expect(field.getAttribute('aria-describedby')).toContain(error.id)
    await waitFor(() => {
      expect(document.activeElement).toBe(field)
    })
    expect(api.setDisplayName).not.toHaveBeenCalled()
    type(field, 'a'.repeat(80))
    expect(screen.queryByText('Use 80 characters or fewer.')).toBeNull()
  })

  it.each([
    [new ApiError(500, 'down'), "We couldn't save your name. Please try again."],
    [new ApiError(401, 'expired'), 'Your session has ended. Please sign in again.'],
  ])('explains a failure: %s', async (failure, message) => {
    renderAt(ACCOUNT_PAGE, accountApi({ setDisplayName: () => Promise.reject(failure) }))
    type(await nameField(), 'Hazel Brightwater')
    fireEvent.click(save())
    expect((await screen.findByRole('alert')).textContent).toBe(message)
  })

  it('says it is saving while the name is sent', async () => {
    renderAt(ACCOUNT_PAGE, accountApi({ setDisplayName: () => pending() }))
    type(await nameField(), 'Hazel Brightwater')
    fireEvent.click(save())
    const button = await screen.findByRole('button', { name: 'Saving…' })
    expect(button.hasAttribute('disabled')).toBe(true)
  })
})

describe('deleting the account', () => {
  it('lists the trees they leave and the trees deleted with it', async () => {
    renderAt(ACCOUNT_PAGE, accountApi())
    const dialog = await openDialog()
    const leaving = within(dialog).getByRole('list', { name: "Trees you'll leave" })
    expect(
      within(leaving)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Ash Family'])
    expect(
      within(dialog).getByText(
        "You're the only member of these trees, so they'll be deleted with everything in them:",
      ),
    ).toBeDefined()
    expect(within(dialog).getByLabelText('Type Hazel family to delete it')).toBeDefined()
    expect(within(dialog).getByLabelText('Type Rowan family to delete it')).toBeDefined()
  })

  it.each([
    ['nothing', '', ''],
    ['one name only', HAZEL.name, ''],
    ['a name in other letter case', HAZEL.name, 'rowan family'],
    ['a name with a space after it', HAZEL.name, `${ROWAN.name} `],
  ])('keeps the button disabled for %s', async (_case, hazel, rowan) => {
    renderAt(ACCOUNT_PAGE, accountApi())
    const dialog = await openDialog()
    typeName(dialog, HAZEL, hazel)
    typeName(dialog, ROWAN, rowan)
    expect(confirmButton(dialog).hasAttribute('disabled')).toBe(true)
  })

  it('deletes the account with every name typed, then signs out to the goodbye page', async () => {
    const api = accountApi()
    const { auth } = renderAt(ACCOUNT_PAGE, api)
    const dialog = await openDialog()
    typeName(dialog, HAZEL, HAZEL.name)
    typeName(dialog, ROWAN, ROWAN.name)
    fireEvent.click(confirmButton(dialog))

    await waitFor(() => {
      expect(auth.signOut).toHaveBeenCalledExactlyOnceWith({ goodbye: true })
    })
    expect(api.deleteAccount).toHaveBeenCalledExactlyOnceWith(TOKEN, [
      { treeId: HAZEL.treeId, name: HAZEL.name },
      { treeId: ROWAN.treeId, name: ROWAN.name },
    ])
  })

  it('needs no names when no tree goes with the account', async () => {
    const api = accountApi({
      trees: [ASH],
      plans: [{ treesToLeave: [ASH.treeId], treesToDelete: [], lastOwnerOf: [] }],
    })
    const { auth } = renderAt(ACCOUNT_PAGE, api)
    const dialog = await openDialog()
    expect(within(dialog).queryByRole('textbox')).toBeNull()
    fireEvent.click(confirmButton(dialog))
    await waitFor(() => {
      expect(auth.signOut).toHaveBeenCalledExactlyOnceWith({ goodbye: true })
    })
    expect(api.deleteAccount).toHaveBeenCalledExactlyOnceWith(TOKEN, [])
  })

  it('says what is happening while it deletes', async () => {
    renderAt(
      ACCOUNT_PAGE,
      accountApi({
        trees: [ASH],
        plans: [{ treesToLeave: [ASH.treeId], treesToDelete: [], lastOwnerOf: [] }],
        deleteAccount: () => pending(),
      }),
    )
    const dialog = await openDialog()
    fireEvent.click(confirmButton(dialog))
    expect(await within(dialog).findByText('Deleting your account…')).toBeDefined()
    expect(within(dialog).queryByRole('button', { name: 'Cancel' })).toBeNull()
  })

  it.each([
    [
      'the trees changed since the page loaded',
      new ApiError(409, 'last', 'last_owner'),
      'Your trees have changed since this page loaded. Check them again below.',
    ],
    [
      'a tree became theirs alone',
      new ApiError(400, 'mismatch', 'confirmation_mismatch'),
      'Your trees have changed since this page loaded. Check them again below.',
    ],
    [
      'a tree is importing',
      new ApiError(409, 'busy', 'import_in_progress'),
      'A tree that would be deleted is busy with an import or clear. Try again once it has finished.',
    ],
    [
      'a tree is still being copied (#219)',
      new ApiError(409, 'busy', 'clone_in_progress'),
      'A tree that would be deleted is still being copied. Try again once it has finished.',
    ],
    [
      'they became an admin since the page loaded (#143)',
      new ApiError(409, 'admin', 'admin_account'),
      "An admin's account can't be deleted here. Stop being an admin first, with pnpm admin --remove.",
    ],
    [
      'anything else',
      new ApiError(500, 'down'),
      "We couldn't delete your account. Please try again.",
    ],
  ])('explains when %s, keeping them signed in', async (_case, error, message) => {
    const api = accountApi({
      trees: [ASH],
      plans: [
        { treesToLeave: [ASH.treeId], treesToDelete: [], lastOwnerOf: [] },
        { treesToLeave: [ASH.treeId], treesToDelete: [], lastOwnerOf: [] },
      ],
      deleteAccount: () => Promise.reject(error),
    })
    const { auth } = renderAt(ACCOUNT_PAGE, api)
    const dialog = await openDialog()
    fireEvent.click(confirmButton(dialog))
    expect((await screen.findByRole('alert')).textContent).toBe(message)
    expect(auth.signOut).not.toHaveBeenCalled()
  })

  it('checks the trees again when they changed since the page loaded', async () => {
    const api = accountApi({
      trees: [BIRCH],
      plans: [
        { treesToLeave: [BIRCH.treeId], treesToDelete: [], lastOwnerOf: [] },
        { treesToLeave: [], treesToDelete: [], lastOwnerOf: [BIRCH.treeId] },
      ],
      deleteAccount: () => Promise.reject(new ApiError(409, 'last', 'last_owner')),
    })
    renderAt(ACCOUNT_PAGE, api)
    fireEvent.click(confirmButton(await openDialog()))
    expect(await screen.findByRole('link', { name: 'Members of Birch Family' })).toBeDefined()
    expect(api.fetchAccountDeletion).toHaveBeenCalledTimes(2)
  })

  it('stays put when cancelled', async () => {
    const api = accountApi()
    const { auth } = renderAt(ACCOUNT_PAGE, api)
    const dialog = await openDialog()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    expect(api.deleteAccount).not.toHaveBeenCalled()
    expect(auth.signOut).not.toHaveBeenCalled()
  })
})

describe('leaving your only tree (#119)', () => {
  it('signs out to the goodbye page too, since the account has gone', async () => {
    const api = accountApi({ trees: [ASH], leaveTree: () => Promise.resolve() })
    const { auth } = renderAt(`/trees/${ASH.treeId}`, api)
    const header = (await screen.findByRole('link', { name: 'Ash Family' })).closest('header')
    if (!header) throw new Error("The tree's name isn't in the header")
    fireEvent.click(within(header).getByRole('button', { name: 'Tree' }))
    fireEvent.click(screen.getByRole('button', { name: 'Leave this tree' }))
    const dialog = await screen.findByRole('dialog', { name: 'Leave Ash Family?' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Leave Ash Family' }))
    await waitFor(() => {
      expect(auth.signOut).toHaveBeenCalledExactlyOnceWith({ goodbye: true })
    })
  })
})
