import type { HistoryEntry, HistoryPage, Me, Role } from '@dendrogeny/domain'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type Api } from '../api.ts'
import {
  CHILD,
  fakeApi,
  FAMILY,
  GRAPH,
  inTurn,
  PARENT_A,
  pending,
  TOKEN,
  TREE,
} from '../testing/fake-api.ts'
import { renderApp, stubBrowser } from '../testing/render-app.tsx'
import { formatWhen } from './words.ts'

// The tree's Recent changes page (#197), in the whole app. Made-up people only.

beforeEach(stubBrowser)
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const PAGE = `/trees/${TREE}/history`
const entryId = (n: number) => `0190a1b2-c3d4-7e5f-8a6b-${String(n).padStart(12, '0')}`

const me = (role: Role = 'viewer'): Me => ({
  userId: 'user-1',
  trees: [{ treeId: TREE, name: 'Larkspur Family', role }],
})

const EDIT: HistoryEntry = {
  entryId: entryId(3),
  at: '2026-12-30T10:05:00.000Z',
  kind: 'edit',
  by: { kind: 'member', you: true },
  treeVersion: 7,
  records: [
    { type: 'person', id: CHILD, action: 'create', version: 1 },
    { type: 'family', id: FAMILY, action: 'update', version: 2 },
  ],
}
const DOWNLOAD: HistoryEntry = {
  entryId: entryId(2),
  at: '2026-12-29T18:30:00.000Z',
  kind: 'download',
  by: { kind: 'former' },
}
const HOME: HistoryEntry = {
  entryId: entryId(1),
  at: '2026-12-28T09:00:00.000Z',
  kind: 'home_person',
  personId: PARENT_A,
  by: { kind: 'admin' },
}

function historyApi(pages: HistoryPage[], role: Role = 'viewer', overrides: Partial<Api> = {}) {
  return fakeApi({
    fetchMe: inTurn(me(role)),
    fetchGraph: inTurn(GRAPH),
    fetchHistory: (_token, _tree, cursor) =>
      Promise.resolve(pages[cursor === undefined ? 0 : Number(cursor)] ?? { entries: [] }),
    ...overrides,
  })
}

/** Each entry in the list, as its text. */
async function listed() {
  const list = await screen.findByRole('list', { name: 'Recent changes' })
  return within(list)
    .getAllByRole('listitem')
    .map((item) => item.textContent)
}

describe('Recent changes', () => {
  it.each<Role>(['viewer', 'editor', 'owner'])('is in the Tree menu for a %s', async (role) => {
    const api = historyApi([{ entries: [] }], role)
    const { history } = renderApp(`/trees/${TREE}`, api)
    fireEvent.click(await screen.findByRole('button', { name: 'Tree' }))
    const tree = screen.getByRole('list', { name: 'Tree' })
    fireEvent.click(within(tree).getByRole('link', { name: 'Recent changes' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Recent changes' })).toBeDefined()
    expect(history.location.pathname).toBe(PAGE)
    expect(document.title).toBe('Recent changes · Example Family Tree')
  })

  it('lists changes newest first: who, when and what, in plain English', async () => {
    const api = historyApi([{ entries: [EDIT, DOWNLOAD, HOME] }])
    renderApp(PAGE, api)
    expect(await listed()).toEqual([
      `YouAdded Wren Larkspur as a child of Ivy Larkspur and Rowan Larkspur${formatWhen(EDIT.at)}`,
      `A former memberDownloaded the tree${formatWhen(DOWNLOAD.at)}`,
      `The site adminSet the home person to Ivy Larkspur${formatWhen(HOME.at)}`,
    ])
    expect(api.fetchHistory).toHaveBeenCalledWith(TOKEN, TREE, undefined)
  })

  it('links the people involved to their pages, and each change to its own page', async () => {
    const api = historyApi([{ entries: [EDIT] }])
    renderApp(PAGE, api)
    const item = within(await screen.findByRole('list', { name: 'Recent changes' })).getByRole(
      'listitem',
    )
    expect(within(item).getByRole('link', { name: 'Wren Larkspur' }).getAttribute('href')).toBe(
      `/trees/${TREE}/people/${CHILD}`,
    )
    expect(within(item).getByRole('link', { name: 'Ivy Larkspur' }).getAttribute('href')).toBe(
      `/trees/${TREE}/people/${PARENT_A}`,
    )
    expect(
      within(item)
        .getByRole('link', { name: formatWhen(EDIT.at) })
        .getAttribute('href'),
    ).toBe(`${PAGE}/${EDIT.entryId}`)
  })

  it('shows more when asked, until there are no more', async () => {
    const api = historyApi([
      { entries: [EDIT], nextCursor: '1' },
      { entries: [DOWNLOAD], nextCursor: '2' },
      { entries: [HOME] },
    ])
    renderApp(PAGE, api)
    expect(await listed()).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
    await waitFor(async () => {
      expect(await listed()).toHaveLength(2)
    })
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
    await waitFor(async () => {
      expect(await listed()).toHaveLength(3)
    })
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull()
    expect(api.fetchHistory.mock.calls.map(([, , cursor]) => cursor)).toEqual([undefined, '1', '2'])
  })

  it('says so while loading, and when nothing has changed yet', async () => {
    const api = historyApi([{ entries: [] }], 'viewer', { fetchHistory: () => pending() })
    renderApp(PAGE, api)
    expect(await screen.findByText('Loading changes…')).toBeDefined()
    cleanup()

    renderApp(PAGE, historyApi([{ entries: [] }]))
    expect(await screen.findByText('No changes have been recorded yet.')).toBeDefined()
    expect(screen.queryByRole('list', { name: 'Recent changes' })).toBeNull()
  })

  it('says when the changes could not be read, and tries again when asked', async () => {
    const api = historyApi([], 'viewer', {
      fetchHistory: inTurn<HistoryPage>(new ApiError(500, 'down'), { entries: [DOWNLOAD] }),
    })
    renderApp(PAGE, api)
    expect(await screen.findByText("We couldn't load the changes.")).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await listed()).toHaveLength(1)
  })

  it('explains that every member sees the history', async () => {
    renderApp(PAGE, historyApi([{ entries: [] }]))
    expect(
      await screen.findByText('Every member of the tree can see who changed what, and when.', {
        exact: false,
      }),
    ).toBeDefined()
  })
})
