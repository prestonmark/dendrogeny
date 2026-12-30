import {
  parseDate,
  type GenealogicalDate,
  type HistoryEntryDetail,
  type Me,
  type Person,
} from '@dendrogeny/domain'
import { cleanup, fireEvent, screen, within } from '@testing-library/react'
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
