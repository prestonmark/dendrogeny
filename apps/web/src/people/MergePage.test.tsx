import {
  parseDate,
  type Change,
  type Family,
  type Me,
  type Person,
  type Role,
  type TreeGraph,
} from '@dendrogeny/domain'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type Api } from '../api.ts'
import { fakeApi, inTurn } from '../testing/fake-api.ts'
import { renderApp, stubBrowser } from '../testing/render-app.tsx'

// Merging two records of one person (#201), in the whole app. Made-up people.

const TREE = 'tree-a'
const ENTRY = '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b'
const id = (n: number) => `29292929-2929-4292-8292-${String(n).padStart(12, '0')}`
const HAZEL = id(1)
const AGAIN = id(2)
const OAK = id(3)
const ROWAN = id(4)
const WILLOW = id(5)
const FERN = id(6)
const F_PARENTS = id(101)
const F_ROWAN = id(102)
const F_AGAIN = id(103)
const S_REGISTER = id(201)

const born = (date: string, place: string) => ({
  type: 'birth' as const,
  date: parseDate(date).date,
  place: { name: place },
})

const PEOPLE: Record<string, Person> = {
  [HAZEL]: {
    id: HAZEL,
    sex: 'female',
    names: [{ given: 'Hazel', surname: 'Brightwater' }],
    events: [born('1850', 'Mossbury')],
    version: 2,
  },
  [AGAIN]: {
    id: AGAIN,
    sex: 'female',
    names: [{ given: 'Hazel', surname: 'Quince', type: 'married' }],
    events: [born('1860', 'Little Fenwick'), { type: 'death', date: parseDate('1921').date }],
    attributes: [{ type: 'occupation', value: 'Weaver' }],
    notes: ['Kept the village records.'],
    citations: [{ sourceId: S_REGISTER }],
    raw: [{ tag: '_HAIR', value: 'RAW-GEDCOM-VALUE', children: [] }],
    version: 5,
  },
}

const GRAPH: TreeGraph = {
  treeVersion: 4,
  people: [
    {
      id: HAZEL,
      sex: 'female',
      name: 'Hazel Brightwater',
      birth: { type: 'birth', date: '1850', year: 1850 },
    },
    {
      id: AGAIN,
      sex: 'female',
      name: 'Hazel Quince',
      birth: { type: 'birth', date: '1860', year: 1860 },
      death: { type: 'death', date: '1921', year: 1921 },
    },
    { id: OAK, sex: 'male', name: 'Oak Brightwater' },
    { id: ROWAN, sex: 'male', name: 'Rowan Quince' },
    { id: WILLOW, sex: 'female', name: 'Willow Quince' },
    { id: FERN, sex: 'male', name: 'Fern Quince' },
  ],
  families: [
    { id: F_PARENTS, partners: [OAK], children: [{ personId: HAZEL }] },
    { id: F_ROWAN, partners: [HAZEL, ROWAN], children: [{ personId: WILLOW }] },
    { id: F_AGAIN, partners: [ROWAN, AGAIN], children: [{ personId: FERN }] },
  ],
}

const FAMILIES: Record<string, Family> = Object.fromEntries(
  GRAPH.families.map((family) => [
    family.id,
    { id: family.id, partners: family.partners, children: family.children, version: 3 },
  ]),
)

/** The tree once merged. */
const MERGED: TreeGraph = {
  treeVersion: 5,
  people: GRAPH.people.filter(({ id: personId }) => personId !== AGAIN),
  families: [
    { id: F_PARENTS, partners: [OAK], children: [{ personId: HAZEL }] },
    {
      id: F_ROWAN,
      partners: [HAZEL, ROWAN],
      children: [{ personId: WILLOW }, { personId: FERN }],
    },
  ],
}

function meAs(role: Role, links: { personId?: string; homePersonId?: string } = {}): Me {
  return { userId: 'user-1', trees: [{ treeId: TREE, name: 'Brightwater Family', role, ...links }] }
}

function mergeApi(overrides: Partial<Api> = {}, me = meAs('editor')) {
  return fakeApi({
    fetchMe: () => Promise.resolve(me),
    fetchGraph: inTurn(GRAPH, MERGED),
    fetchPerson: (_token, _tree, personId) => {
      const person = PEOPLE[personId]
      return person ? Promise.resolve(person) : Promise.reject(new ApiError(404, 'gone'))
    },
    fetchFamily: (_token, _tree, familyId) => {
      const family = FAMILIES[familyId]
      return family ? Promise.resolve(family) : Promise.reject(new ApiError(404, 'gone'))
    },
    fetchSource: () => Promise.reject(new ApiError(404, 'gone')),
    saveChanges: () => Promise.resolve({ treeVersion: 5, entryId: ENTRY, records: [] }),
    ...overrides,
  })
}

const page = (personId = HAZEL, other?: string) =>
  `/trees/${TREE}/people/${personId}/merge${other === undefined ? '' : `?with=${other}`}`

const keep = () => screen.findByRole('group', { name: 'Which one to keep' })
const mergeButton = () => screen.findByRole('button', { name: 'Merge' })

/** The comparison's cells under each person, by the row's heading. */
async function compared(): Promise<Record<string, string[]>> {
  const table = await screen.findByRole('table')
  return Object.fromEntries(
    within(table)
      .getAllByRole('row')
      .slice(1)
      .map((row) => [
        within(row).getByRole('rowheader').textContent,
        within(row)
          .getAllByRole('cell')
          .map((cell) => cell.textContent),
      ]),
  )
}

async function savedChanges(api: ReturnType<typeof mergeApi>): Promise<Change[]> {
  await waitFor(() => {
    expect(api.saveChanges).toHaveBeenCalledTimes(1)
  })
  return api.saveChanges.mock.calls[0]?.[2] ?? []
}

beforeEach(stubBrowser)
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('choosing the other person', () => {
  it('asks for them first, then compares the two', async () => {
    const { history } = renderApp(page(), mergeApi())
    expect(await screen.findByRole('heading', { level: 1, name: 'Merge two people' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Merge' })).toBeNull()

    const box = screen.getByRole('combobox', { name: 'The other record of Hazel Brightwater' })
    box.focus()
    fireEvent.change(box, { target: { value: 'Hazel Q' } })
    fireEvent.keyDown(box, { key: 'Enter' })

    expect(await mergeButton()).toBeTruthy()
    expect(history.location.search).toBe(`?with=${AGAIN}`)
  })

  it.each([
    ['themselves', HAZEL, /Choose someone other than Hazel Brightwater\./],
    ['their partner', ROWAN, /They're partners, so they can't be one person\./],
    ['their child', WILLOW, /One is the other's ancestor, so they can't be one person\./],
  ])('refuses %s, and says why', async (_, other, words) => {
    renderApp(page(HAZEL, other), mergeApi())
    expect(await screen.findByText(words)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Merge' })).toBeNull()
  })

  it('says when the other has gone from the tree, and asks again', async () => {
    renderApp(page(HAZEL, id(9)), mergeApi())
    expect(await screen.findByText('The other record is no longer in this tree.')).toBeTruthy()
    expect(screen.getByRole('combobox', { name: /^The other record of/ })).toBeTruthy()
  })

  it('says when someone in the address isn’t in the tree', async () => {
    renderApp(page(id(9), AGAIN), mergeApi())
    expect(await screen.findByRole('heading', { name: 'Person not found' })).toBeTruthy()
  })

  it('is for editors and owners', async () => {
    const api = mergeApi({}, meAs('viewer'))
    renderApp(page(HAZEL, AGAIN), api)
    expect(await screen.findByText('Only editors and owners can merge people.')).toBeTruthy()
    expect(api.fetchPerson).not.toHaveBeenCalled()
  })
})

describe('comparing the two', () => {
  it('shows each fact side by side, leaving out what neither has, and never raw GEDCOM', async () => {
    renderApp(page(HAZEL, AGAIN), mergeApi())
    expect(await compared()).toEqual({
      Names: ['Hazel Brightwater', 'Hazel Quince (Married name)'],
      Sex: ['Female', 'Female'],
      Events: [
        'Birth: 1850, Mossbury',
        expect.stringMatching(/^Birth: 1860, Little Fenwick.*Death: 1921$/),
      ],
      Facts: ['None', 'Occupation: Weaver'],
      Parents: ['Oak Brightwater', 'None'],
      Partners: ['Rowan Quince', 'Rowan Quince'],
      Children: ['Willow Quince', 'Fern Quince'],
      Notes: ['None', '1'],
      Citations: ['None', '1'],
    })
    expect(document.body.textContent).not.toContain('RAW-GEDCOM-VALUE')
  })

  it('names each column by the person, linking to their page', async () => {
    renderApp(page(HAZEL, AGAIN), mergeApi())
    const headers = within(await screen.findByRole('table')).getAllByRole('columnheader')
    expect(headers.map((header) => header.textContent)).toEqual([
      '',
      expect.stringContaining('Hazel Brightwater'),
      expect.stringContaining('Hazel Quince'),
    ])
    expect(
      within(headers[2] as HTMLElement)
        .getByRole('link')
        .getAttribute('href'),
    ).toBe(`/trees/${TREE}/people/${AGAIN}`)
  })

  it("says when the details couldn't be loaded, and tries again", async () => {
    const fetchPerson = vi
      .fn<Api['fetchPerson']>()
      .mockRejectedValueOnce(new ApiError(500, 'failed'))
      .mockImplementation((_token, _tree, personId) => Promise.resolve(PEOPLE[personId] as Person))
    renderApp(page(HAZEL, AGAIN), mergeApi({ fetchPerson }))
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(await mergeButton()).toBeTruthy()
  })
})

describe('merging', () => {
  it('keeps the person whose page it is, unless the other is chosen', async () => {
    const api = mergeApi()
    renderApp(page(HAZEL, AGAIN), api)
    const [first, second] = within(await keep()).getAllByRole('radio')
    expect((first as HTMLInputElement).checked).toBe(true)
    fireEvent.click(second as HTMLElement)
    fireEvent.click(await mergeButton())

    const changes = await savedChanges(api)
    expect(changes.at(-1)).toEqual({ action: 'delete', type: 'person', id: HAZEL, version: 2 })
    expect(api.saveChanges.mock.calls[0]?.[3]).toEqual({
      kind: 'merge',
      kept: AGAIN,
      merged: HAZEL,
    })
  })

  it('sends the merge as one change: the facts of both, and one family for the couple', async () => {
    const api = mergeApi()
    renderApp(page(HAZEL, AGAIN), api)
    fireEvent.click(await mergeButton())

    const [person, ...others] = await savedChanges(api)
    expect(person).toMatchObject({
      action: 'update',
      type: 'person',
      version: 2,
      record: {
        id: HAZEL,
        names: [PEOPLE[HAZEL]?.names[0], PEOPLE[AGAIN]?.names[0]],
        events: [PEOPLE[HAZEL]?.events?.[0], PEOPLE[AGAIN]?.events?.[1]],
        attributes: PEOPLE[AGAIN]?.attributes,
      },
    })
    expect(others).toEqual([
      {
        action: 'update',
        type: 'family',
        version: 3,
        record: {
          id: F_ROWAN,
          partners: [HAZEL, ROWAN],
          children: [{ personId: WILLOW }, { personId: FERN }],
        },
      },
      { action: 'delete', type: 'family', id: F_AGAIN, version: 3 },
      { action: 'delete', type: 'person', id: AGAIN, version: 5 },
    ])
  })

  it('says when together they have more photos and documents than one can', async () => {
    const photos = (from: number) => Array.from({ length: 251 }, (_, index) => id(from + index))
    const api = mergeApi({
      fetchPerson: (_token, _tree, personId) =>
        Promise.resolve({
          ...(PEOPLE[personId] as Person),
          media: photos(personId === HAZEL ? 1000 : 2000),
        }),
    })
    renderApp(page(HAZEL, AGAIN), api)
    expect(await screen.findByText(/^Together they have more photos and documents/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Merge' })).toBeNull()
  })

  it('asks about each fact that disagrees, starting from the one kept', async () => {
    const api = mergeApi()
    renderApp(page(HAZEL, AGAIN), api)
    const birth = await screen.findByRole('group', { name: 'Birth' })
    const options = () => within(birth).getAllByRole<HTMLInputElement>('radio')
    expect(options().map((option) => option.labels?.[0]?.textContent)).toEqual([
      '1850, Mossbury',
      '1860, Little Fenwick',
    ])
    expect(options().map((option) => option.checked)).toEqual([true, false])
    // The sexes agree, and only one has a death.
    expect(screen.queryByRole('group', { name: 'Sex' })).toBeNull()
    expect(screen.queryByRole('group', { name: 'Death' })).toBeNull()

    fireEvent.click(options()[1] as HTMLElement)
    fireEvent.click(await mergeButton())
    const [person] = await savedChanges(api)
    expect(person).toMatchObject({
      record: { id: HAZEL, events: [PEOPLE[AGAIN]?.events?.[0], PEOPLE[AGAIN]?.events?.[1]] },
    })
  })

  it('keeps a fact chosen when the person to keep changes', async () => {
    const api = mergeApi()
    renderApp(page(HAZEL, AGAIN), api)
    const birth = await screen.findByRole('group', { name: 'Birth' })
    fireEvent.click(within(birth).getByRole('radio', { name: '1850, Mossbury' }))
    fireEvent.click(within(await keep()).getAllByRole('radio')[1] as HTMLElement)
    expect(
      within(birth).getByRole<HTMLInputElement>('radio', { name: '1850, Mossbury' }).checked,
    ).toBe(true)
  })

  it('opens the person kept, saying so, with a link to undo it', async () => {
    const { history } = renderApp(page(HAZEL, AGAIN), mergeApi())
    fireEvent.click(await mergeButton())
    expect(await screen.findByRole('heading', { level: 1, name: 'Hazel Brightwater' })).toBeTruthy()
    expect(history.location.pathname).toBe(`/trees/${TREE}/people/${HAZEL}`)
    const notice = screen
      .getAllByRole('status')
      .find((status) => status.textContent.includes('one person')) as HTMLElement
    expect(notice.textContent).toContain('The two are now one person.')
    expect(
      within(notice)
        .getByRole('link', { name: 'See what changed, or undo it' })
        .getAttribute('href'),
    ).toBe(`/trees/${TREE}/history/${ENTRY}`)
    expect(
      within(notice).getByRole('link', { name: 'Possible duplicates' }).getAttribute('href'),
    ).toBe(`/trees/${TREE}/duplicates`)
  })

  it('moves "This is you" and the home person with the one merged', async () => {
    renderApp(
      page(HAZEL, AGAIN),
      mergeApi({}, meAs('owner', { personId: AGAIN, homePersonId: AGAIN })),
    )
    fireEvent.click(await mergeButton())
    expect(await screen.findByText('This is you.')).toBeTruthy()
    expect(screen.getByText("This is the tree's home person.")).toBeTruthy()
  })

  it.each([
    [
      new ApiError(409, 'x', 'conflict'),
      'Someone else changed one of them or their families just now. Check them again below, then merge.',
    ],
    [new ApiError(409, 'x', 'clear_in_progress'), /The tree is being cleared/],
    [new ApiError(403, 'x', 'forbidden'), 'You can no longer change this tree.'],
    [
      new ApiError(413, 'x', 'record_too_large'),
      'Together they have more notes and details than one person can hold.',
    ],
    [new ApiError(500, 'x'), "We couldn't merge them. Please try again."],
  ])('explains a failure, and stays on the page', async (error, words) => {
    renderApp(
      page(HAZEL, AGAIN),
      mergeApi({
        // Nothing was merged, so loading the tree again gives both.
        fetchGraph: () => Promise.resolve(GRAPH),
        saveChanges: () => Promise.reject(error),
      }),
    )
    fireEvent.click(await mergeButton())
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toMatch(words)
    expect(await mergeButton()).toBeTruthy()
  })

  it('loads both again after a conflict, so the next try is from what is there now', async () => {
    const api = mergeApi({
      fetchGraph: () => Promise.resolve(GRAPH),
      saveChanges: () => Promise.reject(new ApiError(409, 'x', 'conflict')),
    })
    renderApp(page(HAZEL, AGAIN), api)
    await mergeButton()
    const before = api.fetchPerson.mock.calls.length
    fireEvent.click(await mergeButton())
    await screen.findByRole('alert')
    await waitFor(() => {
      expect(api.fetchPerson.mock.calls.length).toBeGreaterThanOrEqual(before + 2)
    })
  })
})
