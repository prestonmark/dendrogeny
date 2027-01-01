import {
  parseDate,
  type ChangesResponse,
  type GenealogicalDate,
  type HistoryEntryDetail,
  type Me,
  type Person,
} from '@dendrogeny/domain'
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
  PARENT_B,
  TOKEN,
  TREE,
} from '../testing/fake-api.ts'
import { renderApp, stubBrowser } from '../testing/render-app.tsx'
import { formatWhen } from './words.ts'

// One change's page (#197): what changed in each record, field by field. Made-up people only.

beforeEach(stubBrowser)
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const ENTRY = '0190a1b2-c3d4-7e5f-8a6b-000000000001'
const PAGE = `/trees/${TREE}/history/${ENTRY}`
const GONE = '33333333-3333-4333-8333-333333333399'
const REGISTER = '88888888-8888-4888-8888-888888888881'
const LOST_SOURCE = '88888888-8888-4888-8888-888888888889'
const AT = '2026-12-30T10:05:00.000Z'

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
  version: 3,
  ...overrides,
})

function entryApi(detail: HistoryEntryDetail | Error, overrides: Partial<Api> = {}) {
  return fakeApi({
    fetchMe: inTurn(ME),
    fetchGraph: inTurn(GRAPH),
    fetchHistoryEntry: inTurn(detail),
    fetchSource: (_token, _tree, sourceId) =>
      sourceId === REGISTER
        ? Promise.resolve({ id: REGISTER, title: 'Fernsby parish register', version: 1 })
        : Promise.reject(new ApiError(404, 'not found')),
    ...overrides,
  })
}

const edit = (
  records: Extract<HistoryEntryDetail, { kind: 'edit' }>['records'],
  copies: HistoryEntryDetail['copies'],
): HistoryEntryDetail => ({
  entryId: ENTRY,
  at: AT,
  kind: 'edit',
  by: { kind: 'member', name: 'Fern L.' },
  treeVersion: 8,
  records,
  copies,
})

/** The changes listed under a record's heading. */
function linesUnder(name: string) {
  const section = screen.getByRole('region', { name })
  return within(section)
    .getAllByRole('listitem')
    .map((item) => item.textContent)
}

describe('a change to records', () => {
  it('heads the page with the summary, who and when', async () => {
    const api = entryApi(
      edit(
        [{ type: 'person', id: PARENT_A, action: 'update', version: 4 }],
        [{ type: 'person', id: PARENT_A, before: ivy(), after: ivy({ version: 4 }) }],
      ),
    )
    renderApp(PAGE, api)
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Edited Ivy Larkspur' }),
    ).toBeDefined()
    expect(screen.getByText(`Fern L. · ${formatWhen(AT)}`)).toBeDefined()
    expect(api.fetchHistoryEntry).toHaveBeenCalledWith(TOKEN, TREE, ENTRY)
    expect(document.title).toBe('Change · Example Family Tree')
  })

  it("lists what changed in a person's fields, under their name linked to their page", async () => {
    const after = ivy({
      names: [{ given: 'Ivy', surname: 'Hale', type: 'married' }],
      events: [{ type: 'birth', date: date('ABT 1850') }],
      citations: [{ sourceId: REGISTER, page: 'Folio 3' }],
      version: 4,
    })
    renderApp(
      PAGE,
      entryApi(
        edit(
          [{ type: 'person', id: PARENT_A, action: 'update', version: 4 }],
          [{ type: 'person', id: PARENT_A, before: ivy(), after }],
        ),
      ),
    )
    await screen.findByRole('region', { name: 'Ivy Larkspur' })
    expect(screen.getByRole('link', { name: 'Ivy Larkspur' }).getAttribute('href')).toBe(
      `/trees/${TREE}/people/${PARENT_A}`,
    )
    expect(await screen.findByText(/Fernsby parish register/)).toBeDefined()
    expect(linesUnder('Ivy Larkspur')).toEqual([
      'Changed the name Ivy Larkspur to Ivy Hale (Married name)',
      'Changed Birth: date from 1850 to about 1850',
      'Added a citation of Fernsby parish register, Folio 3',
    ])
  })

  it('shows a person deleted since by their name at the time, marked as deleted, linked to their history', async () => {
    const gone: Person = {
      id: GONE,
      sex: 'male',
      names: [{ given: 'Bram', surname: 'Larkspur' }],
      version: 2,
    }
    renderApp(
      PAGE,
      entryApi(
        edit(
          [{ type: 'person', id: GONE, action: 'delete', version: 2 }],
          [{ type: 'person', id: GONE, before: gone }],
        ),
      ),
    )
    const section = await screen.findByRole('region', { name: 'Bram Larkspur (deleted)' })
    expect(
      within(section).getByRole('link', { name: 'Bram Larkspur (deleted)' }).getAttribute('href'),
    ).toBe(`/trees/${TREE}/people/${GONE}/history`)
    expect(linesUnder('Bram Larkspur (deleted)')).toEqual([
      'Removed sex male',
      'Removed the name Bram Larkspur',
    ])
    expect(screen.getByRole('heading', { level: 1, name: 'Deleted a person' })).toBeDefined()
  })

  it("lists a family's changes under its partners' names, with each child's relationships", async () => {
    const family = { id: FAMILY, partners: [PARENT_A, PARENT_B], children: [{ personId: CHILD }] }
    renderApp(
      PAGE,
      entryApi(
        edit(
          [{ type: 'family', id: FAMILY, action: 'update', version: 3 }],
          [
            {
              type: 'family',
              id: FAMILY,
              before: { ...family, version: 2 },
              after: {
                ...family,
                children: [{ personId: CHILD, relationships: { [PARENT_B]: 'adopted' } }],
                version: 3,
              },
            },
          ],
        ),
      ),
    )
    const name = 'Family of Ivy Larkspur and Rowan Larkspur'
    await screen.findByRole('region', { name })
    expect(linesUnder(name)).toEqual([
      "Changed Wren Larkspur's relationship to Rowan Larkspur from birth to adopted",
    ])
  })

  it("lists a source's changes under its title", async () => {
    renderApp(
      PAGE,
      entryApi(
        edit(
          [{ type: 'source', id: LOST_SOURCE, action: 'update', version: 2 }],
          [
            {
              type: 'source',
              id: LOST_SOURCE,
              before: { id: LOST_SOURCE, title: 'Mossbury banns', version: 1 },
              after: { id: LOST_SOURCE, title: 'Mossbury banns book', version: 2 },
            },
          ],
        ),
      ),
    )
    await screen.findByRole('region', { name: 'Mossbury banns book' })
    expect(linesUnder('Mossbury banns book')).toEqual([
      'Changed title from Mossbury banns to Mossbury banns book',
    ])
  })

  it("says when no details were kept, or are too large to show, pointing to a person's history", async () => {
    renderApp(
      PAGE,
      entryApi(
        edit(
          [
            { type: 'person', id: PARENT_A, action: 'update', version: 4 },
            { type: 'person', id: GONE, action: 'delete', version: 2 },
          ],
          [
            { type: 'person', id: PARENT_A, unavailable: 'too_large' },
            { type: 'person', id: GONE, unavailable: 'not_kept' },
          ],
        ),
      ),
    )
    const shown = await screen.findByRole('region', { name: 'Ivy Larkspur' })
    expect(within(shown).getByText(/This change is too large to show here./).textContent).toBe(
      "This change is too large to show here. It's in their history.",
    )
    expect(within(shown).getByRole('link', { name: 'their history' }).getAttribute('href')).toBe(
      `/trees/${TREE}/people/${PARENT_A}/history`,
    )
    const gone = screen.getByRole('region', { name: 'A person no longer in the tree' })
    expect(within(gone).getByText('No details of this change were kept.')).toBeDefined()
  })
})

describe('a change made moments ago', () => {
  it('waits for details still being saved, then shows them', async () => {
    const now = new Date().toISOString()
    const records = [
      { type: 'person' as const, id: PARENT_A, action: 'update' as const, version: 4 },
    ]
    const api = entryApi(new Error('unused'), {
      fetchHistoryEntry: inTurn<HistoryEntryDetail>(
        { ...edit(records, [{ type: 'person', id: PARENT_A, unavailable: 'not_kept' }]), at: now },
        {
          ...edit(records, [
            {
              type: 'person',
              id: PARENT_A,
              before: ivy(),
              after: ivy({ sex: 'unknown', version: 4 }),
            },
          ]),
          at: now,
        },
      ),
    })
    renderApp(PAGE, api)
    expect(await screen.findByText('Details are still being saved…')).toBeDefined()
    expect(
      await screen.findByText('Changed sex from female to unknown', {}, { timeout: 5000 }),
    ).toBeDefined()
    expect(screen.queryByText('Details are still being saved…')).toBeNull()
  })
})

describe('other changes', () => {
  it('shows what is known, with nothing to compare', async () => {
    renderApp(
      PAGE,
      entryApi({
        entryId: ENTRY,
        at: AT,
        kind: 'import',
        importId: ENTRY,
        outcome: 'done',
        counts: { people: 40, families: 15, sources: 3 },
        by: { kind: 'former' },
        copies: [],
      }),
    )
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Imported 40 people, 15 families and 3 sources',
      }),
    ).toBeDefined()
    expect(screen.getByText(`A former member · ${formatWhen(AT)}`)).toBeDefined()
    expect(screen.queryByRole('region')).toBeNull()
  })
})

describe('when the change cannot be shown', () => {
  it("says a change that isn't in the history wasn't found", async () => {
    renderApp(PAGE, entryApi(new ApiError(404, 'not found')))
    expect(await screen.findByText("This change isn't in the tree's history.")).toBeDefined()
    expect(screen.getByRole('link', { name: 'Recent changes' }).getAttribute('href')).toBe(
      `/trees/${TREE}/history`,
    )
  })

  it('says when it could not be loaded, and tries again when asked', async () => {
    const api = entryApi(new ApiError(500, 'down'), {
      fetchHistoryEntry: inTurn<HistoryEntryDetail>(new ApiError(500, 'down'), {
        entryId: ENTRY,
        at: AT,
        kind: 'download',
        by: { kind: 'member' },
        copies: [],
      }),
    })
    renderApp(PAGE, api)
    expect(await screen.findByText("We couldn't load this change.")).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Downloaded the tree' }),
    ).toBeDefined()
  })
})

// Undoing the change (#198).

describe('undoing a change', () => {
  const EDITOR: Me = {
    userId: 'user-1',
    trees: [{ treeId: TREE, name: 'Larkspur Family', role: 'editor' }],
  }
  const UNDONE = '0190a1b2-c3d4-7e5f-8a6b-000000000002'
  const DELETION = '0190a1b2-c3d4-7e5f-8a6b-000000000003'
  const before = ivy({ names: [{ given: 'Ivy', surname: 'Hale' }] })
  const EDITED = edit(
    [{ type: 'person', id: PARENT_A, action: 'update', version: 4 }],
    [{ type: 'person', id: PARENT_A, before, after: ivy({ version: 4 }) }],
  )
  const undoButton = () => screen.queryByRole('button', { name: 'Undo this change' })
  const conflict =
    (...conflicts: NonNullable<ApiError['conflicts']>) =>
    () =>
      Promise.reject(new ApiError(409, 'conflict', 'conflict', conflicts))

  /** Opens the page as an editor, then the dialog, and confirms. */
  async function undo(api: Api) {
    const app = renderApp(PAGE, api)
    fireEvent.click(await screen.findByRole('button', { name: 'Undo this change' }))
    const dialog = screen.getByRole('dialog', { name: 'Undo this change?' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Undo this change' }))
    return { ...app, dialog }
  }

  it('asks first, then puts the old copies back and opens the new change', async () => {
    const api = entryApi(EDITED, {
      fetchMe: inTurn(EDITOR),
      saveChanges: () => Promise.resolve({ treeVersion: 9, entryId: UNDONE, records: [] }),
    })
    const { history } = await undo(api)
    await waitFor(() => {
      expect(history.location.pathname).toBe(`/trees/${TREE}/history/${UNDONE}`)
    })
    const record: Partial<Person> = { ...before }
    delete record.version
    expect(api.saveChanges).toHaveBeenCalledWith(
      TOKEN,
      TREE,
      [{ action: 'update', type: 'person', version: 4, record }],
      { kind: 'undo', entryId: ENTRY },
    )
    // The tree is read again, so names and links are right.
    expect(api.fetchGraph.mock.calls.length).toBeGreaterThan(1)
  })

  it('puts them back without a main photo whose file has gone since (#240)', async () => {
    const mainPhoto = { fileId: ENTRY, size: 30_000, mediaId: ENTRY }
    const api = entryApi(
      edit(
        [{ type: 'person', id: PARENT_A, action: 'update', version: 4 }],
        [
          {
            type: 'person',
            id: PARENT_A,
            before: { ...before, mainPhoto },
            after: ivy({ version: 4 }),
          },
        ],
      ),
      {
        fetchMe: inTurn(EDITOR),
        saveChanges: inTurn<ChangesResponse>(
          new ApiError(409, 'conflict', 'conflict', [
            { type: 'person', id: PARENT_A, reason: 'file_missing' },
          ]),
          { treeVersion: 9, entryId: UNDONE, records: [] },
        ),
      },
    )
    const { history } = await undo(api)
    await waitFor(() => {
      expect(history.location.pathname).toBe(`/trees/${TREE}/history/${UNDONE}`)
    })
    const sent = api.saveChanges.mock.calls.map(([, , changes]) => changes[0])
    expect(sent[0]).toMatchObject({ record: { mainPhoto } })
    expect(sent[1]).toMatchObject({ record: { names: before.names } })
    expect(sent[1]).not.toHaveProperty('record.mainPhoto')
  })

  it('changes nothing when cancelled', async () => {
    const api = entryApi(EDITED, { fetchMe: inTurn(EDITOR) })
    renderApp(PAGE, api)
    fireEvent.click(await screen.findByRole('button', { name: 'Undo this change' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.saveChanges).not.toHaveBeenCalled()
  })

  it('names the records changed since, and says the change cannot be undone', async () => {
    const api = entryApi(EDITED, {
      fetchMe: inTurn(EDITOR),
      saveChanges: conflict({ type: 'person', id: PARENT_A, reason: 'changed', currentVersion: 5 }),
    })
    const { dialog } = await undo(api)
    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      "This change can't be undone, because these have changed since: Ivy Larkspur.",
    )
  })

  it('names someone it needs who has been deleted, linking to the change that deleted them', async () => {
    const gone: Person = { id: GONE, sex: 'male', names: [{ given: 'Bram' }], version: 2 }
    const api = entryApi(EDITED, {
      fetchMe: inTurn(EDITOR),
      saveChanges: conflict(
        { type: 'person', id: GONE, reason: 'missing' },
        { type: 'source', id: LOST_SOURCE, reason: 'missing' },
      ),
      fetchPersonHistory: () =>
        Promise.resolve({
          changes: [
            {
              entry: {
                entryId: DELETION,
                at: AT,
                kind: 'edit',
                by: { kind: 'member' },
                treeVersion: 8,
                records: [{ type: 'person', id: GONE, action: 'delete', version: 2 }],
              },
              before: gone,
            },
          ],
        }),
      // Never changed since the history began, so nothing is known of it.
      fetchSourceHistory: () => Promise.resolve({ changes: [] }),
    })
    const { dialog } = await undo(api)
    const link = await within(dialog).findByRole('link', { name: 'Bram' })
    expect(link.getAttribute('href')).toBe(`/trees/${TREE}/history/${DELETION}`)
    expect(within(dialog).getByRole('alert').textContent).toBe(
      'This change needs records no longer in the tree: Bram and a source no longer in the tree. Put them back first, then try again.',
    )
  })

  it('explains when the tree is busy, and when the role was taken away', async () => {
    for (const [error, words] of [
      [
        new ApiError(409, 'busy', 'import_in_progress'),
        'The tree is busy with an import. Try again when it has finished.',
      ],
      [new ApiError(403, 'forbidden'), 'You can no longer change this tree.'],
      [new ApiError(413, 'large', 'change_too_large'), 'This change is too large to undo at once.'],
      [new ApiError(500, 'down'), "We couldn't undo this change. Please try again."],
    ] as const) {
      const { dialog } = await undo(
        entryApi(EDITED, { fetchMe: inTurn(EDITOR), saveChanges: () => Promise.reject(error) }),
      )
      expect((await within(dialog).findByRole('alert')).textContent).toBe(words)
      cleanup()
    }
  })

  it('is not offered to viewers, nor for a summary entry', async () => {
    renderApp(PAGE, entryApi(EDITED))
    await screen.findByRole('region', { name: 'Ivy Larkspur' })
    expect(undoButton()).toBeNull()
    cleanup()

    renderApp(
      PAGE,
      entryApi(
        { entryId: ENTRY, at: AT, kind: 'download', by: { kind: 'member' }, copies: [] },
        { fetchMe: inTurn(EDITOR) },
      ),
    )
    await screen.findByRole('heading', { level: 1, name: 'Downloaded the tree' })
    expect(undoButton()).toBeNull()
  })

  it('says why to editors when details are missing or the change is too large', async () => {
    const records = [
      { type: 'person' as const, id: PARENT_A, action: 'update' as const, version: 4 },
    ]
    for (const [unavailable, words] of [
      ['not_kept', "This change can't be undone, because not all its details were kept."],
      ['too_large', "This change can't be undone, because it's too large."],
    ] as const) {
      renderApp(
        PAGE,
        entryApi(edit(records, [{ type: 'person', id: PARENT_A, unavailable }]), {
          fetchMe: inTurn(EDITOR),
        }),
      )
      expect(await screen.findByText(words)).toBeDefined()
      expect(undoButton()).toBeNull()
      cleanup()
    }
  })

  it('links a change that put something back to the change it undid', async () => {
    const about = { kind: 'undo' as const, entryId: UNDONE }
    renderApp(PAGE, entryApi({ ...EDITED, about } as HistoryEntryDetail))
    const link = await screen.findByRole('link', { name: 'See the change it undid' })
    expect(link.getAttribute('href')).toBe(`/trees/${TREE}/history/${UNDONE}`)
  })
})

// Removing one record's history (#211).

describe("removing a record's history", () => {
  const as = (role: 'owner' | 'editor'): Me => ({
    userId: 'user-1',
    trees: [{ treeId: TREE, name: 'Larkspur Family', role }],
  })
  const REMOVE = { name: /^Remove this history/ }
  const family = { id: FAMILY, partners: [PARENT_A, PARENT_B], children: [] }
  const CHANGED = edit(
    [
      { type: 'person', id: PARENT_A, action: 'update', version: 4 },
      { type: 'family', id: FAMILY, action: 'create', version: 1 },
    ],
    [
      { type: 'person', id: PARENT_A, before: ivy(), after: ivy({ sex: 'unknown', version: 4 }) },
      { type: 'family', id: FAMILY, after: { ...family, version: 1 } },
    ],
  )

  it('says when details were removed, and that the change cannot be undone', async () => {
    renderApp(
      PAGE,
      entryApi(
        edit(
          [
            { type: 'person', id: PARENT_A, action: 'update', version: 4 },
            { type: 'person', id: GONE, action: 'delete', version: 2 },
          ],
          [
            { type: 'person', id: PARENT_A, unavailable: 'removed' },
            { type: 'person', id: GONE, unavailable: 'removed' },
          ],
        ),
        { fetchMe: inTurn(as('editor')) },
      ),
    )
    for (const name of ['Ivy Larkspur', 'A person no longer in the tree']) {
      const section = await screen.findByRole('region', { name })
      expect(
        within(section).getByText('These details were removed from the history.'),
      ).toBeDefined()
    }
    expect(
      screen.getByText(
        "This change can't be undone, because some of its details were removed from the history.",
      ),
    ).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Undo this change' })).toBeNull()
  })

  it('lets an owner remove the history of a family or source here, as they have no history page', async () => {
    const api = entryApi(CHANGED, {
      fetchMe: inTurn(as('owner')),
      fetchHistoryEntry: inTurn<HistoryEntryDetail>(CHANGED, {
        ...CHANGED,
        copies: [
          ...CHANGED.copies.slice(0, 1),
          { type: 'family', id: FAMILY, unavailable: 'removed' },
        ],
      }),
      removeRecordHistory: () => Promise.resolve(),
    })
    renderApp(PAGE, api)
    const title = 'Family of Ivy Larkspur and Rowan Larkspur'
    const section = await screen.findByRole('region', { name: title })
    // A person's is on their own history page.
    expect(
      within(screen.getByRole('region', { name: 'Ivy Larkspur' })).queryByRole('button', REMOVE),
    ).toBeNull()
    fireEvent.click(within(section).getByRole('button', REMOVE))
    const dialog = screen.getByRole('dialog', { name: 'Remove this history?' })
    expect(api.removeRecordHistory).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove this history' }))

    expect(await screen.findByText('These details were removed from the history.')).toBeDefined()
    expect(api.removeRecordHistory).toHaveBeenCalledWith(TOKEN, TREE, 'family', FAMILY)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('is not offered to editors', async () => {
    renderApp(PAGE, entryApi(CHANGED, { fetchMe: inTurn(as('editor')) }))
    await screen.findByRole('region', { name: 'Ivy Larkspur' })
    expect(screen.queryByRole('button', REMOVE)).toBeNull()
  })
})
