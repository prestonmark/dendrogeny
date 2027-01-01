import type {
  ChangesResponse,
  HistoryCopy,
  HistoryEditEntry,
  HistoryEntryDetail,
  HistoryMedia,
  HistoryRecord,
  Media,
  Person,
  RecordChange,
  Role,
} from '@dendrogeny/domain'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type Api } from '../api.ts'
import { inTurn, PARENT_A, TREE } from '../testing/fake-api.ts'
import {
  ENTRY as SAVED,
  FAIR,
  fileOf,
  LETTER,
  MAIN,
  MILL,
  PEOPLE,
  photosApi,
  RECORDS,
} from '../testing/photos.ts'
import { renderApp, stubBrowser } from '../testing/render-app.tsx'

// Photos and documents in the history's pages (#243), in the whole app. Made-up people and files.

beforeEach(() => {
  stubBrowser()
  // Everything is near the screen.
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      callback: (entries: { isIntersecting: boolean }[]) => void
      constructor(callback: typeof this.callback) {
        this.callback = callback
      }
      observe() {
        this.callback([{ isIntersecting: true }])
      }
      disconnect = vi.fn()
    },
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const entryId = (n: number) => `0190a1b2-c3d4-7e5f-8a6b-${String(n).padStart(12, '0')}`
const ENTRY = entryId(1)
const GONE = '55555555-5555-4555-8555-000000000099'
const RECENT = `/trees/${TREE}/history`
const PAGE = `${RECENT}/${ENTRY}`
const PERSON_HISTORY = `/trees/${TREE}/people/${PARENT_A}/history`
const AT = '2026-12-30T10:05:00.000Z'

function record(mediaId: string): Media {
  const found = RECORDS[mediaId]
  if (!found) throw new Error('No such photo')
  return found
}
function ivy(overrides: Partial<Person> = {}): Person {
  const found = PEOPLE[PARENT_A]
  if (!found) throw new Error('No such person')
  return { ...found, ...overrides }
}

const said = (
  change: HistoryMedia['change'],
  mediaId: string,
  format: HistoryMedia['format'] = 'jpeg',
): HistoryMedia => ({ id: mediaId, change, fileId: fileOf(mediaId), format })

function edit(
  records: HistoryRecord[],
  media: HistoryMedia[],
  overrides: Partial<HistoryEditEntry> = {},
): HistoryEditEntry {
  return {
    entryId: ENTRY,
    at: AT,
    kind: 'edit',
    by: { kind: 'member', you: true },
    treeVersion: 7,
    records,
    media,
    ...overrides,
  }
}
const ivyChanged: HistoryRecord = { type: 'person', id: PARENT_A, action: 'update', version: 2 }

const PHOTO: Media = { ...record(MILL), id: GONE, fileId: fileOf(GONE), version: 1 }
/** A photo taken off Ivy as it was deleted, which isn't in the tree now. */
const DELETION: HistoryEntryDetail & HistoryEditEntry = {
  ...edit(
    [{ type: 'media', id: GONE, action: 'delete', version: 1 }, ivyChanged],
    [said('deleted', GONE)],
  ),
  copies: [
    { type: 'media', id: GONE, before: PHOTO },
    {
      type: 'person',
      id: PARENT_A,
      before: ivy({ media: [GONE] }),
      after: ivy({ media: [], version: 2 }),
    },
  ],
}

/** As the API answers once these files have gone: it leaves them out. */
const withoutFiles =
  (...mediaIds: string[]): Api['fetchFileLinks'] =>
  async (token, tree, files) => {
    const gone = new Set(mediaIds.map(fileOf))
    const all = await photosApi().fetchFileLinks(token, tree, files)
    return { ...all, links: all.links.filter(({ fileId }) => !gone.has(fileId)) }
  }

const entryApi = (
  detail: HistoryEntryDetail,
  role: Role = 'viewer',
  overrides: Partial<Api> = {},
) => photosApi(role, { fetchHistoryEntry: () => Promise.resolve(detail), ...overrides })

/** The photos shown within something, by their addresses. */
const picturesIn = (element: HTMLElement) =>
  [...element.querySelectorAll('img')]
    .map(({ src }) => src)
    .filter((src) => src.startsWith('https://media.example.com/'))
const small = (mediaId: string) => `https://media.example.com/${fileOf(mediaId)}/small`

const linesIn = (element: HTMLElement) =>
  within(element)
    .getAllByRole('listitem')
    .map(({ textContent }) => textContent)
const undoButton = () => screen.queryByRole('button', { name: 'Undo this change' })

describe('Recent changes', () => {
  const show = (entries: HistoryEditEntry[], overrides: Partial<Api> = {}) =>
    renderApp(
      RECENT,
      photosApi('viewer', { fetchHistory: () => Promise.resolve({ entries }), ...overrides }),
    )
  const items = async () =>
    within(await screen.findByRole('list', { name: 'Recent changes' })).getAllByRole('listitem')

  it('shows the small version of each photo a change was about, and says what it did', async () => {
    show([
      edit([ivyChanged], [said('linked', FAIR)], { entryId: entryId(3) }),
      edit(DELETION.records, DELETION.media ?? [], { entryId: entryId(2) }),
      edit([ivyChanged], []),
    ])
    const [linked, deleted, other] = await items()
    if (!linked || !deleted || !other) throw new Error('expected three changes')
    expect(linked.textContent).toContain('Linked a photo to Ivy Larkspur')
    await waitFor(() => {
      expect(picturesIn(linked)).toEqual([small(FAIR)])
    })
    // A deleted photo can still be seen while its file is kept.
    expect(deleted.textContent).toContain('Deleted a photo')
    expect(picturesIn(deleted)).toEqual([small(GONE)])
    expect(other.querySelector('img')).toBeNull()
  })

  it('shows up to four, and counts the rest', async () => {
    const ids = [1, 2, 3, 4, 5, 6].map((n) => `55555555-5555-4555-8555-${String(n).repeat(12)}`)
    show([
      edit(
        [ivyChanged],
        ids.map((mediaId) => said('added', mediaId)),
      ),
    ])
    const [item] = await items()
    if (!item) throw new Error('expected a change')
    expect(item.textContent).toContain('Added 6 photos to Ivy Larkspur')
    await waitFor(() => {
      expect(picturesIn(item)).toEqual(ids.slice(0, 4).map(small))
    })
    expect(within(item).getByText('and 2 more')).toBeDefined()
  })

  it('shows none for a document, or for a photo whose file has gone', async () => {
    const api = { fetchFileLinks: vi.fn(withoutFiles(GONE)) }
    show([edit([], [said('added', LETTER, 'pdf')]), { ...DELETION, entryId: entryId(2) }], api)
    const [added, deleted] = await items()
    if (!added || !deleted) throw new Error('expected two changes')
    expect(added.querySelector('img')).toBeNull()
    await waitFor(() => {
      expect(deleted.querySelector('img')).toBeNull()
    })
    expect(api.fetchFileLinks).toHaveBeenCalled()
    expect(deleted.textContent).not.toContain("couldn't be shown")
  })
})

describe("a person's history", () => {
  const show = (changes: RecordChange[], role: Role = 'viewer', overrides: Partial<Api> = {}) => {
    const api = photosApi(role, {
      fetchPersonHistory: () => Promise.resolve({ changes }),
      fetchPerson: () => Promise.resolve(ivy({ version: changes[0]?.after?.version ?? 1 })),
      ...overrides,
    })
    renderApp(PERSON_HISTORY, api)
    return api
  }
  const changes = async () => {
    const list = await screen.findByRole('list', { name: 'Changes' })
    return within(list)
      .getAllByRole('listitem')
      .filter(({ parentElement }) => parentElement === list)
  }

  it('says which photos they were linked to, unlinked from, and lost, with small versions', async () => {
    show([
      {
        entry: { ...DELETION, entryId: entryId(3) },
        before: ivy({ media: [GONE], version: 3 }),
        after: ivy({ media: [], version: 4 }),
      },
      {
        entry: edit([{ ...ivyChanged, version: 3 }], [said('unlinked', FAIR)], {
          entryId: entryId(2),
        }),
        before: ivy({ media: [FAIR, GONE], version: 2 }),
        after: ivy({ media: [GONE], version: 3 }),
      },
      {
        entry: edit([ivyChanged], [said('linked', MILL)]),
        before: ivy({ media: [], version: 1 }),
        after: ivy({ media: [MILL], version: 2 }),
      },
    ])
    const [deleted, unlinked, linked] = await changes()
    if (!deleted || !unlinked || !linked) throw new Error('expected three changes')
    expect(linked.textContent).toContain('Linked a photo to Ivy Larkspur')
    await within(linked).findByText('Added the photo “Outside the mill”')
    expect(unlinked.textContent).toContain('Unlinked a photo from Ivy Larkspur')
    expect(linesIn(unlinked)).toEqual(['Removed a photo'])
    expect(deleted.textContent).toContain('Deleted a photo')
    expect(linesIn(deleted)).toEqual(['Removed a photo no longer in the tree'])
    await waitFor(() => {
      expect([deleted, unlinked, linked].map(picturesIn)).toEqual([
        [small(GONE)],
        [small(FAIR)],
        [small(MILL)],
      ])
    })
  })

  const OLDER: RecordChange = {
    entry: edit([{ ...ivyChanged, version: 1 }], []),
    after: ivy({ media: [MILL, GONE], version: 1 }),
  }
  const NEWER: RecordChange = {
    entry: edit([ivyChanged], [], { entryId: entryId(2) }),
    before: ivy({ media: [MILL, GONE], version: 1 }),
    after: ivy({ media: [MILL], version: 2 }),
  }
  const refused = (...conflicts: NonNullable<ApiError['conflicts']>) =>
    new ApiError(409, 'conflict', 'conflict', conflicts)
  const saved: ChangesResponse = { treeVersion: 9, entryId: SAVED, records: [] }

  async function restore() {
    fireEvent.click(await screen.findByRole('button', { name: /^Restore this version/ }))
    const dialog = screen.getByRole('dialog', { name: 'Restore this version?' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Restore this version' }))
  }

  it('restores an older version without photos deleted since, and says so', async () => {
    const api = show([NEWER, OLDER], 'editor', {
      saveChanges: inTurn<ChangesResponse>(
        refused({ type: 'media', id: GONE, reason: 'missing' }),
        saved,
      ),
    })
    await restore()
    const notice = await screen.findByText(/The earlier version is now the current one\./)
    expect(notice.textContent).toBe(
      'The earlier version is now the current one. 1 photo or document no longer in the tree was left out.',
    )
    const sent = api.saveChanges.mock.calls.map(([, , changes]) => changes[0])
    expect(sent[0]).toMatchObject({ record: { media: [MILL, GONE] } })
    expect(sent[1]).toMatchObject({ record: { media: [MILL] } })
  })

  it('leaves out a main photo whose file has gone as well, and says both', async () => {
    const older = { ...OLDER, after: ivy({ media: [MILL, GONE], mainPhoto: MAIN, version: 1 }) }
    const api = show([NEWER, older], 'editor', {
      saveChanges: inTurn<ChangesResponse>(
        refused({ type: 'media', id: GONE, reason: 'missing' }),
        refused({ type: 'person', id: PARENT_A, reason: 'file_missing' }),
        saved,
      ),
    })
    await restore()
    const notice = await screen.findByText(/The earlier version is now the current one\./)
    expect(notice.textContent).toBe(
      'The earlier version is now the current one. 1 photo or document no longer in the tree was left out. The main photo was left out, because its file has gone.',
    )
    const last = api.saveChanges.mock.calls[2]?.[2][0]
    expect(last).toMatchObject({ record: { media: [MILL] } })
    expect(last).not.toHaveProperty('record.mainPhoto')
  })
})

describe("a change's page", () => {
  const region = (name: string) => screen.findByRole('region', { name })

  it('says what changed in a photo, under its title linked to its page, with its small version', async () => {
    const after = record(MILL)
    renderApp(
      PAGE,
      entryApi({
        ...edit(
          [{ type: 'media', id: MILL, action: 'update', version: 3 }],
          [said('edited', MILL)],
        ),
        copies: [
          { type: 'media', id: MILL, before: { ...after, title: 'The mill', version: 2 }, after },
        ],
      }),
    )
    expect(await screen.findByRole('heading', { level: 1, name: 'Edited a photo' })).toBeDefined()
    const card = await region('Outside the mill')
    expect(linesIn(card)).toEqual(['Changed title from The mill to Outside the mill'])
    await waitFor(() => {
      expect(
        within(card).getByRole('link', { name: 'Outside the mill' }).getAttribute('href'),
      ).toBe(`/trees/${TREE}/media/${MILL}`)
    })
    await waitFor(() => {
      expect(picturesIn(card)).toEqual([small(MILL)])
    })
  })

  it('shows a deleted photo by its title at the time, and as taken off whoever had it', async () => {
    renderApp(PAGE, entryApi(DELETION))
    const card = await region('Outside the mill (deleted)')
    await waitFor(() => {
      expect(picturesIn(card)).toEqual([small(GONE)])
    })
    expect(within(card).queryByRole('link')).toBeNull()
    expect(linesIn(await region('Ivy Larkspur'))).toEqual(['Removed the photo “Outside the mill”'])
  })

  it('calls one added with no details a photo or a document, and has no more to say of it', async () => {
    const letter: Media = { ...record(LETTER), title: undefined }
    const copies = [
      { type: 'media', id: FAIR, after: record(FAIR) },
      { type: 'media', id: LETTER, after: letter },
    ] as HistoryCopy[]
    renderApp(
      PAGE,
      entryApi({
        ...edit(
          [
            { type: 'media', id: FAIR, action: 'create', version: 1 },
            { type: 'media', id: LETTER, action: 'create', version: 1 },
          ],
          [said('added', FAIR), said('added', LETTER, 'pdf')],
        ),
        copies,
      }),
    )
    for (const name of ['A photo', 'A document']) {
      expect((await region(name)).textContent).not.toContain('Nothing shown here changed')
    }
  })

  it('offers an editor to undo a deletion while the file is kept', async () => {
    renderApp(PAGE, entryApi(DELETION, 'editor'))
    expect(await screen.findByRole('button', { name: 'Undo this change' })).toBeDefined()
    expect(screen.queryByText(/file has gone/)).toBeNull()
  })

  const GONE_WORDS =
    'Its file has gone. The file of a deleted photo or document is kept for 30 days.'

  it("says the file has gone after 30 days, and doesn't offer to undo the deletion", async () => {
    renderApp(PAGE, entryApi(DELETION, 'editor', { fetchFileLinks: withoutFiles(GONE) }))
    expect(
      await screen.findByText("This change can't be undone, because the photo's file has gone."),
    ).toBeDefined()
    const card = await region('Outside the mill (deleted)')
    expect(within(card).getByText(GONE_WORDS)).toBeDefined()
    expect(card.querySelector('img')).toBeNull()
    expect(undoButton()).toBeNull()
    cleanup()

    // A viewer, who can't undo anything, is told of the file all the same.
    renderApp(PAGE, entryApi(DELETION, 'viewer', { fetchFileLinks: withoutFiles(GONE) }))
    expect(await screen.findByText(GONE_WORDS)).toBeDefined()
    expect(screen.queryByText(/can't be undone/)).toBeNull()
  })

  it("still offers it when it couldn't find out, as saving checks again", async () => {
    const api = entryApi(DELETION, 'editor', {
      fetchFileLinks: () => Promise.reject(new ApiError(500, 'down')),
    })
    renderApp(PAGE, api)
    expect(await screen.findByRole('button', { name: 'Undo this change' })).toBeDefined()
    expect(screen.queryByText(/file has gone/)).toBeNull()
  })

  async function undo(api: Api) {
    const app = renderApp(PAGE, api)
    fireEvent.click(await screen.findByRole('button', { name: 'Undo this change' }))
    const dialog = screen.getByRole('dialog', { name: 'Undo this change?' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Undo this change' }))
    return { ...app, dialog }
  }
  const conflict = (...conflicts: NonNullable<ApiError['conflicts']>) =>
    new ApiError(409, 'conflict', 'conflict', conflicts)

  it('says so too when the file goes just as the deletion is undone', async () => {
    const { dialog } = await undo(
      entryApi(DELETION, 'editor', {
        saveChanges: () =>
          Promise.reject(conflict({ type: 'media', id: GONE, reason: 'file_missing' })),
      }),
    )
    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      "This change can't be undone, because the photo's file has gone.",
    )
  })

  it('links to the deletion of a photo that undoing an unlinking needs', async () => {
    const unlinked: HistoryEntryDetail = {
      ...edit([ivyChanged], [said('unlinked', GONE)]),
      copies: [
        {
          type: 'person',
          id: PARENT_A,
          before: ivy({ media: [GONE] }),
          after: ivy({ media: [], version: 2 }),
        },
      ],
    }
    const { dialog } = await undo(
      entryApi(unlinked, 'editor', {
        saveChanges: () => Promise.reject(conflict({ type: 'media', id: GONE, reason: 'missing' })),
        fetchMediaHistory: () =>
          Promise.resolve({
            changes: [{ entry: { ...DELETION, entryId: entryId(5) }, before: PHOTO }],
          }),
      }),
    )
    const link = await within(dialog).findByRole('link', { name: 'Outside the mill' })
    expect(link.getAttribute('href')).toBe(`${RECENT}/${entryId(5)}`)
  })

  it('brings a deleted person back without a photo deleted since, and says so', async () => {
    const deleted: HistoryEntryDetail = {
      ...edit([{ ...ivyChanged, action: 'delete' }], []),
      copies: [{ type: 'person', id: PARENT_A, before: ivy({ media: [MILL, GONE], version: 2 }) }],
    }
    const undone: HistoryEntryDetail = {
      ...edit([{ ...ivyChanged, action: 'create', version: 3 }], [], {
        entryId: SAVED,
        about: { kind: 'undo', entryId: ENTRY },
      }),
      copies: [{ type: 'person', id: PARENT_A, after: ivy({ media: [MILL], version: 3 }) }],
    }
    const api = entryApi(deleted, 'editor', {
      fetchHistoryEntry: (_token, _tree, wanted) =>
        Promise.resolve(wanted === SAVED ? undone : deleted),
      saveChanges: inTurn<ChangesResponse>(
        conflict({ type: 'media', id: GONE, reason: 'missing' }),
        { treeVersion: 9, entryId: SAVED, records: [] },
      ),
    })
    const { history } = await undo(api)
    expect(
      await screen.findByText('1 photo or document no longer in the tree was left out.'),
    ).toBeDefined()
    expect(history.location.pathname).toBe(`${RECENT}/${SAVED}`)
    expect(api.saveChanges.mock.calls[1]?.[2][0]).toMatchObject({ record: { media: [MILL] } })
  })

  it("tells an owner that removing a deleted photo's history deletes its file at once", async () => {
    const FILE_TOO = 'Its file is deleted too, straight away.'
    const open = async (name: string) => {
      fireEvent.click(
        within(await region(name)).getByRole('button', { name: /^Remove this history/ }),
      )
      return screen.getByRole('dialog', { name: 'Remove this history?' })
    }
    renderApp(PAGE, entryApi(DELETION, 'owner'))
    expect((await open('Outside the mill (deleted)')).textContent).toContain(FILE_TOO)
    cleanup()

    // One still in the tree keeps its file.
    const added: HistoryEntryDetail = {
      ...edit([{ type: 'media', id: MILL, action: 'create', version: 1 }], [said('added', MILL)]),
      copies: [{ type: 'media', id: MILL, after: record(MILL) }],
    }
    renderApp(PAGE, entryApi(added, 'owner'))
    await within(await region('Outside the mill')).findByRole('link')
    expect((await open('Outside the mill')).textContent).not.toContain(FILE_TOO)
  })
})
