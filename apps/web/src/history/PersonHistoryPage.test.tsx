import {
  parseDate,
  type ChangesResponse,
  type GenealogicalDate,
  type HistoryEditEntry,
  type Me,
  type Person,
  type RecordChange,
  type RecordHistoryPage,
} from '@dendrogeny/domain'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type Api } from '../api.ts'
import {
  fakeApi,
  GRAPH,
  inTurn,
  PARENT_A,
  PARENT_B,
  pending,
  TOKEN,
  TREE,
} from '../testing/fake-api.ts'
import { renderApp, stubBrowser } from '../testing/render-app.tsx'
import { formatWhen } from './words.ts'

// A person's history page (#214): each change to them, newest first, with what changed in their
// fields. Made-up people only.

beforeEach(stubBrowser)
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const GONE = '33333333-3333-4333-8333-333333333399'
const REGISTER = '88888888-8888-4888-8888-888888888881'
const pageOf = (personId: string) => `/trees/${TREE}/people/${personId}/history`
const entryId = (n: number) => `0190a1b2-c3d4-7e5f-8a6b-${String(n).padStart(12, '0')}`
const AT_1 = '2026-12-28T09:00:00.000Z'
const AT_2 = '2026-12-30T10:05:00.000Z'

const ME: Me = {
  userId: 'user-1',
  trees: [{ treeId: TREE, name: 'Larkspur Family', role: 'viewer' }],
}

function date(text: string): GenealogicalDate {
  const parsed = parseDate(text)
  if (parsed.warning) throw new Error(`"${text}" gave ${parsed.warning}`)
  return parsed.date
}

const ivy = (overrides: Partial<Person> = {}): Person => ({
  id: PARENT_A,
  sex: 'female',
  names: [{ given: 'Ivy', surname: 'Larkspur' }],
  events: [{ type: 'birth', date: date('1850') }],
  version: 2,
  ...overrides,
})

const bram = (overrides: Partial<Person> = {}): Person => ({
  id: GONE,
  sex: 'male',
  names: [{ given: 'Bram', surname: 'Larkspur' }],
  version: 2,
  ...overrides,
})

function entry(
  n: number,
  at: string,
  records: HistoryEditEntry['records'],
  by: HistoryEditEntry['by'] = { kind: 'member', you: true },
): HistoryEditEntry {
  return { entryId: entryId(n), at, kind: 'edit', by, treeVersion: n, records }
}

/** Ivy added by you, then her birth date and a citation changed by Fern with Rowan's. */
const ADDED: RecordChange = {
  entry: entry(1, AT_1, [{ type: 'person', id: PARENT_A, action: 'create', version: 1 }]),
  after: ivy({ version: 1 }),
}
const EDITED: RecordChange = {
  entry: entry(
    2,
    AT_2,
    [
      { type: 'person', id: PARENT_A, action: 'update', version: 2 },
      { type: 'person', id: PARENT_B, action: 'update', version: 5 },
    ],
    { kind: 'member', name: 'Fern L.' },
  ),
  before: ivy({ version: 1 }),
  after: ivy({
    events: [{ type: 'birth', date: date('ABT 1850') }],
    citations: [{ sourceId: REGISTER, page: 'Folio 3' }],
  }),
}

function historyApi(
  pages: RecordHistoryPage[],
  overrides: Partial<Api> = {},
  person: Person = ivy(),
) {
  return fakeApi({
    fetchMe: inTurn(ME),
    fetchGraph: inTurn(GRAPH),
    fetchPerson: () => Promise.resolve(person),
    fetchPersonHistory: (_token, _tree, _person, cursor) =>
      Promise.resolve(pages[cursor === undefined ? 0 : Number(cursor)] ?? { changes: [] }),
    fetchSource: (_token, _tree, sourceId) =>
      sourceId === REGISTER
        ? Promise.resolve({ id: REGISTER, title: 'Fernsby parish register', version: 1 })
        : Promise.reject(new ApiError(404, 'not found')),
    ...overrides,
  })
}

async function changeList() {
  return screen.findByRole('list', { name: 'Changes' })
}

/** Each change listed, as the list item. */
async function listed() {
  return within(await changeList())
    .getAllByRole('listitem')
    .filter((item) => item.parentElement?.getAttribute('aria-label') === 'Changes')
}

describe("a person's history", () => {
  it('heads the page with their name, and who made the last change and when', async () => {
    const api = historyApi([{ changes: [EDITED, ADDED] }])
    renderApp(pageOf(PARENT_A), api)
    expect(
      await screen.findByRole('heading', { level: 1, name: 'History of Ivy Larkspur' }),
    ).toBeDefined()
    expect(await screen.findByText(`Last changed by Fern L. on ${formatWhen(AT_2)}`)).toBeDefined()
    expect(api.fetchPersonHistory).toHaveBeenCalledWith(TOKEN, TREE, PARENT_A, undefined)
    expect(document.title).toBe('History · Example Family Tree')
  })

  it("lists each change newest first, with who, the change's summary, what changed in their fields and a link to the change", async () => {
    renderApp(pageOf(PARENT_A), historyApi([{ changes: [EDITED, ADDED] }]))
    const [edited, added] = await listed()
    if (!edited || !added) throw new Error('expected two changes')

    expect(within(edited).getByText('Fern L.')).toBeDefined()
    expect(edited.textContent).toContain('Edited Ivy Larkspur and Rowan Larkspur')
    expect(await within(edited).findByText(/Fernsby parish register/)).toBeDefined()
    expect(
      within(within(edited).getByRole('list'))
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([
      'Changed Birth: date from 1850 to about 1850',
      'Added a citation of Fernsby parish register, Folio 3',
    ])
    expect(
      within(edited)
        .getByRole('link', { name: formatWhen(AT_2) })
        .getAttribute('href'),
    ).toBe(`/trees/${TREE}/history/${entryId(2)}`)

    expect(within(added).getByText('You')).toBeDefined()
    expect(added.textContent).toContain('Added Ivy Larkspur')
    expect(
      within(within(added).getByRole('list'))
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Set sex to female', 'Added the name Ivy Larkspur', 'Added Birth: 1850'])
  })

  it('links back to their page', async () => {
    renderApp(pageOf(PARENT_A), historyApi([{ changes: [EDITED] }]))
    await changeList()
    expect(screen.getByRole('link', { name: 'Back to Ivy Larkspur' }).getAttribute('href')).toBe(
      `/trees/${TREE}/people/${PARENT_A}`,
    )
  })

  it('loads more with Show more, until there are no more', async () => {
    const api = historyApi([{ changes: [EDITED], nextCursor: '1' }, { changes: [ADDED] }])
    renderApp(pageOf(PARENT_A), api)
    expect(await listed()).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
    await waitFor(async () => {
      expect(await listed()).toHaveLength(2)
    })
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull()
    expect(api.fetchPersonHistory.mock.calls.map(([, , , cursor]) => cursor)).toEqual([
      undefined,
      '1',
    ])
  })

  it('says so while loading, and when no change to them has been recorded', async () => {
    renderApp(pageOf(PARENT_A), historyApi([], { fetchPersonHistory: () => pending() }))
    expect(await screen.findByText('Loading the history…')).toBeDefined()
    cleanup()

    // Imported and never edited: version 1, with nothing to wait for.
    renderApp(pageOf(PARENT_A), historyApi([{ changes: [] }], {}, ivy({ version: 1 })))
    expect(
      await screen.findByText('No changes to this person have been recorded yet.'),
    ).toBeDefined()
    expect(screen.queryByRole('list', { name: 'Changes' })).toBeNull()
    expect(screen.queryByText('The latest change is still being saved…')).toBeNull()
  })

  it('says when the history could not be read, and tries again when asked', async () => {
    const api = historyApi([], {
      fetchPersonHistory: inTurn<RecordHistoryPage>(new ApiError(500, 'down'), {
        changes: [EDITED],
      }),
    })
    renderApp(pageOf(PARENT_A), api)
    expect(await screen.findByText("We couldn't load the history.")).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await listed()).toHaveLength(1)
  })
})

describe('a change made moments ago', () => {
  it('waits while their latest version is still being saved, then shows it', async () => {
    // Ivy is at version 3, but the history so far ends at version 2.
    const latest: RecordChange = {
      entry: entry(3, new Date().toISOString(), [
        { type: 'person', id: PARENT_A, action: 'update', version: 3 },
      ]),
      before: ivy(),
      after: ivy({ sex: 'unknown', version: 3 }),
    }
    const api = historyApi(
      [],
      {
        fetchPersonHistory: inTurn<RecordHistoryPage>(
          { changes: [EDITED, ADDED] },
          { changes: [latest, EDITED, ADDED] },
        ),
      },
      ivy({ version: 3 }),
    )
    renderApp(pageOf(PARENT_A), api)
    expect(await screen.findByText('The latest change is still being saved…')).toBeDefined()
    expect(
      await screen.findByText('Changed sex from female to unknown', {}, { timeout: 5000 }),
    ).toBeDefined()
    expect(screen.queryByText('The latest change is still being saved…')).toBeNull()
  })

  it('stops waiting after two minutes, and says the latest change is not in the history yet', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const api = historyApi([{ changes: [EDITED, ADDED] }], {}, ivy({ version: 3 }))
    renderApp(pageOf(PARENT_A), api)
    expect(await screen.findByText('The latest change is still being saved…')).toBeDefined()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2 * 60 * 1000 + 1000)
    })
    expect(
      await screen.findByText("The latest change to this person isn't in the history yet."),
    ).toBeDefined()
    expect(screen.queryByText('The latest change is still being saved…')).toBeNull()
    const calls = api.fetchPersonHistory.mock.calls.length
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000)
    })
    expect(api.fetchPersonHistory.mock.calls.length).toBe(calls)
  })
})

describe('a person since deleted', () => {
  const DELETED: RecordChange = {
    entry: entry(4, AT_2, [{ type: 'person', id: GONE, action: 'delete', version: 2 }]),
    before: bram(),
  }
  const RENAMED: RecordChange = {
    entry: entry(3, AT_1, [{ type: 'person', id: GONE, action: 'update', version: 2 }]),
    before: bram({ names: [{ given: 'Bran', surname: 'Larkspur' }], version: 1 }),
    after: bram(),
  }

  it('shows them by their name at the time, marked as deleted, with every change', async () => {
    const api = historyApi([{ changes: [DELETED, RENAMED] }])
    renderApp(pageOf(GONE), api)
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'History of Bram Larkspur (deleted)',
      }),
    ).toBeDefined()
    const [deleted, renamed] = await listed()
    expect(deleted?.textContent).toContain('Deleted a person')
    expect(renamed?.textContent).toContain('Changed the name Bran Larkspur to Bram Larkspur')
    expect(screen.queryByRole('link', { name: /^Back to/ })).toBeNull()
    expect(screen.getByRole('link', { name: 'Recent changes' }).getAttribute('href')).toBe(
      `/trees/${TREE}/history`,
    )
    // There's no person to read now, so nothing to wait for.
    expect(api.fetchPerson).not.toHaveBeenCalled()
  })

  it('says someone neither in the tree nor in its history was not found', async () => {
    renderApp(pageOf(GONE), historyApi([{ changes: [] }]))
    expect(await screen.findByRole('heading', { level: 1, name: 'Person not found' })).toBeDefined()
    expect(screen.getByText('No one in this tree has this address.')).toBeDefined()
    expect(document.title).toBe('Person not found · Example Family Tree')
  })
})

// Restoring a version (#198).

describe('restoring a version', () => {
  const EDITOR: Me = {
    userId: 'user-1',
    trees: [{ treeId: TREE, name: 'Larkspur Family', role: 'editor' }],
  }
  const asEditor = (overrides: Partial<Api> = {}): Partial<Api> => ({
    fetchMe: inTurn(EDITOR),
    saveChanges: () => Promise.resolve({ treeVersion: 9, entryId: entryId(9), records: [] }),
    ...overrides,
  })
  const RESTORE = { name: /^Restore this version/ }

  /** Confirms in the dialog that's open. */
  function confirm() {
    const dialog = screen.getByRole('dialog', { name: 'Restore this version?' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Restore this version' }))
    return dialog
  }
  /** What a change carries: the record without its version. */
  const content = (person: Person) => {
    const record: Partial<Person> = { ...person }
    delete record.version
    return record
  }

  it('is offered on each version but the current one, to editors only', async () => {
    renderApp(pageOf(PARENT_A), historyApi([{ changes: [EDITED, ADDED] }], asEditor()))
    await screen.findByRole('button', RESTORE)
    const [edited, added] = await listed()
    if (!edited || !added) throw new Error('expected two changes')
    expect(within(edited).queryByRole('button', RESTORE)).toBeNull()
    expect(within(added).getByRole('button', RESTORE)).toBeDefined()
    cleanup()

    renderApp(pageOf(PARENT_A), historyApi([{ changes: [EDITED, ADDED] }]))
    await listed()
    expect(screen.queryByRole('button', RESTORE)).toBeNull()
  })

  it('asks first, then makes that copy the current version and says so', async () => {
    const api = historyApi([{ changes: [EDITED, ADDED] }], asEditor())
    renderApp(pageOf(PARENT_A), api)
    fireEvent.click(await screen.findByRole('button', RESTORE))
    expect(api.saveChanges).not.toHaveBeenCalled()
    const dialog = confirm()
    expect(dialog.textContent).toContain('Their family links stay as they are.')

    expect(await screen.findByText('The earlier version is now the current one.')).toBeDefined()
    expect(api.saveChanges).toHaveBeenCalledWith(
      TOKEN,
      TREE,
      [{ action: 'update', type: 'person', version: 2, record: content(ivy({ version: 1 })) }],
      { kind: 'restore', entryId: entryId(1), type: 'person', id: PARENT_A },
    )
    expect(api.fetchGraph.mock.calls.length).toBeGreaterThan(1)
  })

  it('leaves out a main photo whose file has gone since (#240)', async () => {
    const gone = new ApiError(409, 'conflict', 'conflict', [
      { type: 'person', id: PARENT_A, reason: 'file_missing' },
    ])
    const saved = { treeVersion: 9, entryId: entryId(9), records: [] }
    const mainPhoto = { fileId: entryId(7), size: 30_000, mediaId: entryId(8) }
    const added = { ...ADDED, after: ivy({ version: 1, mainPhoto }) }
    const api = historyApi(
      [{ changes: [EDITED, added] }],
      asEditor({ saveChanges: inTurn<ChangesResponse>(gone, saved) }),
    )
    renderApp(pageOf(PARENT_A), api)
    fireEvent.click(await screen.findByRole('button', RESTORE))
    confirm()
    expect(
      await screen.findByText(
        'The earlier version is now the current one. The main photo was left out, because its file has gone.',
      ),
    ).toBeDefined()
    expect(api.saveChanges.mock.calls[0]?.[2][0]).toMatchObject({ record: { mainPhoto } })
    expect(api.saveChanges.mock.calls[1]?.[2]).toEqual([
      { action: 'update', type: 'person', version: 2, record: content(ivy({ version: 1 })) },
    ])
  })

  it('offers how they were before the first change kept, once every change is listed', async () => {
    // Ivy was imported, so only her first edit has the version that came with the file.
    renderApp(pageOf(PARENT_A), historyApi([{ changes: [EDITED] }], asEditor()))
    const first = await screen.findByRole('region', { name: 'Before these changes' })
    fireEvent.click(within(first).getByRole('button', RESTORE))
    confirm()
    expect(await screen.findByText('The earlier version is now the current one.')).toBeDefined()
    cleanup()

    renderApp(
      pageOf(PARENT_A),
      historyApi([{ changes: [EDITED], nextCursor: '1' }, { changes: [ADDED] }], asEditor()),
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Show more' }))
    await waitFor(async () => {
      expect(await listed()).toHaveLength(2)
    })
    expect(screen.queryByRole('region', { name: 'Before these changes' })).toBeNull()
  })

  it('makes a deleted person again, saying how to put back their family links too', async () => {
    const deleted: RecordChange = {
      entry: entry(4, AT_2, [{ type: 'person', id: GONE, action: 'delete', version: 2 }]),
      before: bram(),
    }
    const api = historyApi([{ changes: [deleted] }], asEditor())
    renderApp(pageOf(GONE), api)
    fireEvent.click(await screen.findByRole('button', RESTORE))
    const dialog = confirm()
    expect(dialog.textContent).toContain('without their family links')
    expect(
      within(dialog)
        .getByRole('link', { name: 'the change that deleted them' })
        .getAttribute('href'),
    ).toBe(`/trees/${TREE}/history/${entryId(4)}`)
    await waitFor(() => {
      expect(api.saveChanges).toHaveBeenCalledWith(
        TOKEN,
        TREE,
        [{ action: 'create', type: 'person', deletedVersion: 2, record: content(bram()) }],
        { kind: 'restore', entryId: entryId(4), type: 'person', id: GONE },
      )
    })
  })

  it('says when they have changed since the page was loaded, and restores nothing', async () => {
    const api = historyApi(
      [{ changes: [EDITED, ADDED] }],
      asEditor({
        saveChanges: () =>
          Promise.reject(
            new ApiError(409, 'conflict', 'conflict', [
              { type: 'person', id: PARENT_A, reason: 'changed', currentVersion: 3 },
            ]),
          ),
      }),
    )
    renderApp(pageOf(PARENT_A), api)
    fireEvent.click(await screen.findByRole('button', RESTORE))
    const dialog = confirm()
    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'Someone else changed this person just now. Check their history, then restore the version again if you still want to.',
    )
  })

  it('waits for the change that brought a deleted person back', async () => {
    // Ivy was deleted at version 2 and is back at 3, but the history so far ends with the deletion.
    const deleted: RecordChange = {
      entry: entry(3, AT_2, [{ type: 'person', id: PARENT_A, action: 'delete', version: 2 }]),
      before: ivy(),
    }
    renderApp(pageOf(PARENT_A), historyApi([{ changes: [deleted] }], {}, ivy({ version: 3 })))
    expect(await screen.findByText('The latest change is still being saved…')).toBeDefined()
    cleanup()

    // Deleted since the graph was read: the history already has the latest.
    renderApp(pageOf(PARENT_A), historyApi([{ changes: [deleted] }], {}, ivy()))
    await listed()
    expect(screen.queryByText('The latest change is still being saved…')).toBeNull()
  })
})

// Removing a person's history (#211).

describe('removing the history', () => {
  const as = (role: 'owner' | 'editor'): Partial<Api> => ({
    fetchMe: inTurn<Me>({
      userId: 'user-1',
      trees: [{ treeId: TREE, name: 'Larkspur Family', role }],
    }),
  })
  const REMOVE = { name: 'Remove this history' }
  const removed = (change: RecordChange): RecordChange => ({ entry: change.entry, removed: true })
  const DELETED: RecordChange = {
    entry: entry(4, AT_2, [{ type: 'person', id: GONE, action: 'delete', version: 2 }]),
    before: bram(),
  }

  function confirm() {
    const dialog = screen.getByRole('dialog', { name: 'Remove this history?' })
    fireEvent.click(within(dialog).getByRole('button', REMOVE))
    return dialog
  }

  it('asks an owner first, saying what goes and what stays, then shows each change without details', async () => {
    const api = historyApi([], {
      ...as('owner'),
      fetchPersonHistory: inTurn<RecordHistoryPage>(
        { changes: [EDITED, ADDED] },
        { changes: [removed(EDITED), removed(ADDED)] },
      ),
      removeRecordHistory: () => Promise.resolve(),
    })
    renderApp(pageOf(PARENT_A), api)
    fireEvent.click(await screen.findByRole('button', REMOVE))
    expect(api.removeRecordHistory).not.toHaveBeenCalled()
    const dialog = confirm()
    expect(dialog.textContent).toContain("This can't be undone.")
    expect(dialog.textContent).toContain('Their details in the tree stay as they are.')

    expect(await screen.findByText('The history has been removed.')).toBeDefined()
    expect(api.removeRecordHistory).toHaveBeenCalledWith(TOKEN, TREE, 'person', PARENT_A)
    const items = await listed()
    expect(items).toHaveLength(2)
    for (const item of items) {
      expect(item.textContent).toContain('These details were removed from the history.')
      expect(within(item).queryByRole('button', { name: /^Restore/ })).toBeNull()
    }
    expect(items[0]?.textContent).toContain('Fern L.')
    // Nothing is left to remove, and no copy is still on its way.
    expect(screen.queryByRole('button', REMOVE)).toBeNull()
    expect(screen.queryByText('The latest change is still being saved…')).toBeNull()
  })

  it('is not offered to editors, nor changed by cancelling', async () => {
    renderApp(pageOf(PARENT_A), historyApi([{ changes: [EDITED, ADDED] }], as('editor')))
    await listed()
    expect(screen.queryByRole('button', REMOVE)).toBeNull()
    cleanup()

    const api = historyApi([{ changes: [EDITED, ADDED] }], as('owner'))
    renderApp(pageOf(PARENT_A), api)
    fireEvent.click(await screen.findByRole('button', REMOVE))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.removeRecordHistory).not.toHaveBeenCalled()
  })

  it('no longer names someone deleted once their history is removed', async () => {
    const api = historyApi([], {
      ...as('owner'),
      fetchPersonHistory: inTurn<RecordHistoryPage>(
        { changes: [DELETED] },
        { changes: [removed(DELETED)] },
      ),
      removeRecordHistory: () => Promise.resolve(),
    })
    renderApp(pageOf(GONE), api)
    await screen.findByRole('heading', { level: 1, name: 'History of Bram Larkspur (deleted)' })
    fireEvent.click(await screen.findByRole('button', REMOVE))
    // There are no details left in the tree to mention.
    expect(confirm().textContent).not.toContain('in the tree stay')
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'History of someone no longer in the tree',
      }),
    ).toBeDefined()
    expect(screen.queryByText(/Bram/)).toBeNull()
  })

  it('offers it again, and restoring, for changes made after a removal', async () => {
    renderApp(
      pageOf(PARENT_A),
      historyApi([{ changes: [EDITED, removed(ADDED)] }], as('owner'), ivy({ version: 3 })),
    )
    expect(await screen.findByRole('button', REMOVE)).toBeDefined()
    const [edited, added] = await listed()
    if (!edited || !added) throw new Error('expected two changes')
    expect(within(edited).getByRole('button', { name: /^Restore/ })).toBeDefined()
    expect(within(added).queryByRole('button', { name: /^Restore/ })).toBeNull()
  })

  it('explains when it could not be removed', async () => {
    for (const [error, words] of [
      [
        new ApiError(409, 'busy', 'clear_in_progress'),
        'The tree is being cleared. Try again when it has finished.',
      ],
      [new ApiError(403, 'forbidden'), 'Only an owner can remove history from this tree.'],
      [new ApiError(500, 'down'), "We couldn't remove all of this history. Please try again."],
    ] as const) {
      renderApp(
        pageOf(PARENT_A),
        historyApi([{ changes: [EDITED, ADDED] }], {
          ...as('owner'),
          removeRecordHistory: () => Promise.reject(error),
        }),
      )
      fireEvent.click(await screen.findByRole('button', REMOVE))
      expect((await within(confirm()).findByRole('alert')).textContent).toBe(words)
      cleanup()
    }
  })
})

describe('a change made by a merged import (#202)', () => {
  const counts = { people: 0, families: 0, sources: 0 }
  const imported: RecordChange = {
    entry: {
      entryId: entryId(3),
      at: AT_2,
      kind: 'import',
      importId: '99999999-9999-4999-8999-999999999991',
      outcome: 'done',
      counts,
      changed: { ...counts, people: 1 },
      by: { kind: 'member', name: 'Fern L.' },
    },
    before: ivy({ version: 1 }),
    after: ivy({ events: [{ type: 'birth', date: date('3 JUN 1850') }] }),
  }

  it('says so, with what it changed', async () => {
    renderApp(pageOf(PARENT_A), historyApi([{ changes: [imported, ADDED] }]))
    const [first] = await listed()
    if (!first) throw new Error('expected a change')
    expect(within(first).getByText('Fern L.')).toBeDefined()
    expect(first.textContent).toContain('Merged a file into the tree')
    expect(
      within(within(first).getByRole('list'))
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Changed Birth: date from 1850 to 3 June 1850'])
  })

  it("doesn't wait for a change to be saved once an owner has removed its copies", async () => {
    const { entry } = imported
    renderApp(pageOf(PARENT_A), historyApi([{ changes: [{ entry, removed: true }] }]))
    const [first] = await listed()
    expect(first?.textContent).toContain('Merged a file into the tree')
    expect(screen.queryByText(/still being saved/)).toBeNull()
  })
})
