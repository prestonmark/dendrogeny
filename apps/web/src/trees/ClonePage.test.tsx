import type { CloneJob, Me, TreeSummary } from '@dendrogeny/domain'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type Api } from '../api.ts'
import { CHILD, cloneJobs, EMPTY_GRAPH, fakeApi, GRAPH, JOB, TOKEN } from '../testing/fake-api.ts'
import { renderApp, stubBrowser } from '../testing/render-app.tsx'

// Cloning a tree from the web app (#219): who can, the form, following the copy, and where it
// leads. Made-up trees. The Tree menu's item is tested with the menus, in Header.test.tsx.

beforeEach(stubBrowser)

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const COPY = '55555555-5555-4555-8555-555555555555'
const ASH: TreeSummary = { treeId: 'tree-a', name: 'Ash Family', role: 'owner' }
const BIRCH: TreeSummary = { treeId: 'tree-b', name: 'Birch Family', role: 'viewer' }
const ASH_CLONE = `/trees/${ASH.treeId}/clone`

/**
 * An API for someone in the trees given, whose /api/me includes a copy once it's started. The
 * job is running when it starts, and done at the first check.
 */
function cloneApi(trees: TreeSummary[], overrides: Partial<Api> = {}, started?: CloneJob) {
  const mine = [...trees]
  return fakeApi({
    fetchMe: () => Promise.resolve<Me>({ userId: 'user-1', trees: [...mine] }),
    fetchGraph: () => Promise.resolve(GRAPH),
    startClone: (_token, _treeId, name) => {
      const tree: TreeSummary = { treeId: COPY, name, role: 'owner' }
      // The home person is copied too, once the job is done; /api/me says so.
      mine.push({ ...tree, homePersonId: CHILD })
      return Promise.resolve({ tree, clone: started ?? cloneJobs.running })
    },
    fetchClone: () => Promise.resolve(cloneJobs.done),
    ...overrides,
  })
}

const pageHeading = (name: string) => screen.findByRole('heading', { level: 1, name })
const nameField = () => screen.findByRole<HTMLInputElement>('textbox', { name: "New tree's name" })
const clone = async () => {
  await nameField()
  fireEvent.click(screen.getByRole('button', { name: 'Clone tree' }))
}
const banner = () => within(screen.getByRole('banner'))

describe('the page', () => {
  it("has a title, a way back, and the new tree's name filled in", async () => {
    renderApp(ASH_CLONE, cloneApi([ASH]))
    expect(await pageHeading('Clone this tree')).toBeDefined()
    await waitFor(() => {
      expect(document.title).toBe('Clone this tree · Example Family Tree')
    })
    expect((await nameField()).value).toBe('Copy of Ash Family')
    expect(screen.getByRole('link', { name: 'Cancel' }).getAttribute('href')).toBe('/trees/tree-a')
  })

  it("says what's copied, what isn't, and that the two trees are separate", async () => {
    renderApp(ASH_CLONE, cloneApi([ASH]))
    expect(
      await screen.findByText(
        "This makes a new tree with a copy of everyone in Ash Family, and its families and sources. You'll be its owner, and no one else can see it until you invite them.",
      ),
    ).toBeDefined()
    expect(
      screen.getByText(
        'Members, "This is me" links and history aren\'t copied. Later changes to one tree don\'t reach the other.',
      ),
    ).toBeDefined()
  })

  it('is open to a viewer who owns another tree', async () => {
    renderApp(`/trees/${BIRCH.treeId}/clone`, cloneApi([ASH, BIRCH]))
    expect((await nameField()).value).toBe('Copy of Birch Family')
  })

  it("tells someone who owns no tree that they can't, without a form", async () => {
    renderApp(`/trees/${BIRCH.treeId}/clone`, cloneApi([BIRCH]))
    expect(await screen.findByText('Only people who own a tree can clone one.')).toBeDefined()
    expect(screen.queryByRole('textbox', { name: "New tree's name" })).toBeNull()
    expect(screen.getByRole('link', { name: 'Back to the tree' }).getAttribute('href')).toBe(
      '/trees/tree-b',
    )
  })

  it.each([
    ['a blank name', '   ', 'Give the tree a name.'],
    ['a name over 100 characters', 'x'.repeat(101), 'Keep the name to 100 characters or fewer.'],
    [
      'a name with a web address',
      'Smith tree: see smith-family.example',
      "Tree names can't contain web addresses.",
    ],
  ])(
    'refuses %s next to the field, which takes focus, without cloning',
    async (_, name, message) => {
      const api = cloneApi([ASH])
      renderApp(ASH_CLONE, api)
      fireEvent.change(await nameField(), { target: { value: name } })
      await clone()

      const field = await nameField()
      await waitFor(() => {
        expect(document.activeElement).toBe(field)
      })
      expect(field.getAttribute('aria-invalid')).toBe('true')
      const describedBy = (field.getAttribute('aria-describedby') ?? '').split(' ')
      expect(describedBy.map((id) => document.getElementById(id)?.textContent)).toContain(message)
      expect(api.startClone).not.toHaveBeenCalled()
    },
  )
})

describe('following the copy', () => {
  it('shows progress, in place of the form, while the copy is made', async () => {
    const api = cloneApi([ASH], { fetchClone: () => new Promise(() => undefined) })
    renderApp(ASH_CLONE, api)
    await clone()
    expect((await screen.findByRole('status')).textContent).toBe(
      "Copying… A large tree can take a minute or two. You can leave this page: the copy is already in your list of trees, and fills in when it's done.",
    )
    expect(screen.queryByRole('textbox', { name: "New tree's name" })).toBeNull()
    // Already in their list, which gives them Your trees in the menu.
    fireEvent.click(screen.getByRole('button', { name: 'Tree' }))
    expect(await screen.findByRole('link', { name: 'Your trees' })).toBeDefined()
  })

  it('checks every two seconds under the new tree, and opens it when done, saying what it has', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
    const jobs: CloneJob[] = [cloneJobs.running, cloneJobs.running, cloneJobs.done]
    const api = cloneApi([ASH], {
      fetchClone: () => Promise.resolve(jobs.shift() ?? cloneJobs.done),
    })
    const { history } = renderApp(ASH_CLONE, api)
    fireEvent.change(await nameField(), { target: { value: '  Ash scratch copy ' } })
    await clone()
    await waitFor(() => {
      expect(api.fetchClone).toHaveBeenCalledTimes(1)
    })
    expect(api.startClone).toHaveBeenCalledExactlyOnceWith(TOKEN, ASH.treeId, 'Ash scratch copy')
    expect(api.fetchClone).toHaveBeenCalledWith(TOKEN, COPY, JOB)
    await vi.advanceTimersByTimeAsync(2000)
    expect(api.fetchClone).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(2000)

    expect(await pageHeading('Family tree')).toBeDefined()
    expect(history.location.pathname).toBe(`/trees/${COPY}`)
    expect(banner().getByRole('link', { name: 'Ash scratch copy' })).toBeDefined()
    expect(
      screen.getByText(
        'This is your new copy, with 40 people, 15 families and 1 source. No one else can see it until you invite them.',
      ),
    ).toBeDefined()
    expect(api.fetchClone).toHaveBeenCalledTimes(3)
  })

  it('opens it centered on the home person, which is copied, not on the first person', async () => {
    renderApp(ASH_CLONE, cloneApi([ASH]))
    await clone()
    expect(
      await screen.findByRole('group', { name: 'Family tree centered on Wren Larkspur' }),
    ).toBeDefined()
  })

  it('opens it at once when the copy is done by the time it is started', async () => {
    const api = cloneApi([ASH], {}, cloneJobs.done)
    const { history } = renderApp(ASH_CLONE, api)
    await clone()
    await pageHeading('Family tree')
    expect(history.location.pathname).toBe(`/trees/${COPY}`)
    expect(api.fetchClone).not.toHaveBeenCalled()
  })

  it("lets someone who left the page stay where they went, once it's done", async () => {
    let answer: (job: CloneJob) => void = () => undefined
    const api = cloneApi([ASH], {
      fetchClone: () => new Promise<CloneJob>((resolve) => (answer = resolve)),
      fetchMembers: () => Promise.resolve([]),
    })
    const { history } = renderApp(ASH_CLONE, api)
    await clone()
    await screen.findByText(/^Copying…/)
    fireEvent.click(screen.getByRole('button', { name: 'Tree' }))
    fireEvent.click(await screen.findByRole('link', { name: 'Members' }))
    await pageHeading('Members')
    answer(cloneJobs.done)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(history.location.pathname).toBe('/trees/tree-a/members')
  })
})

describe('opening the copy early', () => {
  it("fills it in when it's done", async () => {
    let answer: (job: CloneJob) => void = () => undefined
    let copied = false
    const api = cloneApi([ASH], {
      fetchClone: () => new Promise<CloneJob>((resolve) => (answer = resolve)),
      fetchGraph: (_token, treeId) =>
        Promise.resolve(treeId === COPY && !copied ? EMPTY_GRAPH : GRAPH),
    })
    const { history } = renderApp(ASH_CLONE, api)
    await clone()
    await screen.findByText(/^Copying…/)
    fireEvent.click(screen.getByRole('button', { name: 'Tree' }))
    fireEvent.click(await screen.findByRole('link', { name: 'Your trees' }))
    fireEvent.click(await screen.findByRole('link', { name: 'Copy of Ash Family' }))
    expect(await screen.findByText('This tree is empty.')).toBeDefined()

    copied = true
    answer(cloneJobs.done)
    expect(
      await screen.findByRole('group', { name: 'Family tree centered on Wren Larkspur' }),
    ).toBeDefined()
    expect(history.location.pathname).toBe(`/trees/${COPY}`)
  })
})

describe('refusals', () => {
  it.each([
    [
      'the limit on trees',
      new ApiError(409, 'limit', 'tree_limit'),
      'You already own 20 trees, the most anyone can. Delete one to make room.',
    ],
    [
      'losing the right to',
      new ApiError(403, 'refused', 'forbidden'),
      'You need to be a member of this tree, and to own a tree, to clone it.',
    ],
    [
      'an import running',
      new ApiError(409, 'busy', 'import_in_progress'),
      'The tree is busy with an import. Try again when it has finished.',
    ],
    [
      'a clear running',
      new ApiError(409, 'busy', 'clear_in_progress'),
      'The tree is being cleared. Try again when it has finished.',
    ],
    [
      'the tree still being copied itself',
      new ApiError(409, 'busy', 'clone_in_progress'),
      'The tree is still being copied. Try again when it has finished.',
    ],
    [
      'an ended session',
      new ApiError(401, 'ended'),
      'Your session has ended. Please sign in again.',
    ],
    ['anything else', new Error('down'), "We couldn't clone the tree. Please try again."],
  ])('explains %s, keeping the name typed', async (_, error, message) => {
    renderApp(ASH_CLONE, cloneApi([ASH], { startClone: () => Promise.reject(error) }))
    fireEvent.change(await nameField(), { target: { value: 'Ash scratch copy' } })
    await clone()
    expect((await screen.findByRole('alert')).textContent).toBe(message)
    expect((await nameField()).value).toBe('Ash scratch copy')
  })
})

describe('failures', () => {
  const AGAIN = 'Delete the copy from its Manage page, then clone the tree again.'

  it.each([
    [
      'source_changed',
      `The tree kept changing while it was being copied, so nothing was copied. ${AGAIN}`,
    ],
    ['timed_out', `Copying took too long and stopped, so the copy isn't complete. ${AGAIN}`],
    ['internal_error', `Something went wrong, so the copy isn't complete. ${AGAIN}`],
  ] as const)("says why (%s), with a link to the copy's Manage page", async (failure, message) => {
    const api = cloneApi([ASH], { fetchClone: () => Promise.resolve(cloneJobs.failed(failure)) })
    const { history } = renderApp(ASH_CLONE, api)
    await clone()
    expect((await screen.findByRole('alert')).textContent).toBe(message)
    expect(
      screen.getByRole('link', { name: 'Manage Copy of Ash Family' }).getAttribute('href'),
    ).toBe(`/trees/${COPY}/manage`)
    expect(screen.queryByRole('textbox', { name: "New tree's name" })).toBeNull()
    expect(history.location.pathname).toBe(ASH_CLONE)
  })

  it("says so when the job couldn't be started, without checking on it", async () => {
    const api = cloneApi([ASH], {}, cloneJobs.failed('internal_error'))
    renderApp(ASH_CLONE, api)
    await clone()
    expect((await screen.findByRole('alert')).textContent).toMatch(/^Something went wrong/)
    expect(api.fetchClone).not.toHaveBeenCalled()
  })

  it.each([
    [
      'the check fails',
      new Error('down'),
      "We couldn't check on the copy. It may still be going: open it in a minute or two to see.",
    ],
    [
      'the session ends',
      new ApiError(401, 'ended'),
      'Your session has ended. Please sign in again.',
    ],
  ])('explains when %s, with a link to the copy', async (_, error, message) => {
    renderApp(ASH_CLONE, cloneApi([ASH], { fetchClone: () => Promise.reject(error) }))
    await clone()
    expect((await screen.findByRole('alert')).textContent).toBe(message)
    expect(screen.getByRole('link', { name: 'Open Copy of Ash Family' }).getAttribute('href')).toBe(
      `/trees/${COPY}`,
    )
  })
})
