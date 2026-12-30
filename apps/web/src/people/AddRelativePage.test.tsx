import type { Change, Family, Me, Role, TreeGraph } from '@dendrogeny/domain'
import { createMemoryHistory } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type Api } from '../api.ts'
import { App } from '../App.tsx'
import type { AuthClient } from '../auth/auth-client.ts'
import { createQueryClient } from '../query-client.ts'
import { fakeApi } from '../testing/fake-api.ts'

// Adding a parent, partner, child or brother or sister from someone's page (#91), in the whole
// app. Made-up people.

const TREE = 'tree-a'
const TOKEN = 'access-token-1'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const id = (n: number) => `12121212-1212-4121-8121-${String(n).padStart(12, '0')}`
const HAZEL = id(1)
const OAK = id(2)
const ELM = id(3)
const BIRCH = id(4)
const ASH = id(5)
const HOLLY = id(6)
const ROWAN = id(7)
const WILLOW = id(8)
const FERN = id(9)
const LONE = id(10)
const F_PARENTS = id(101)
const F_OAK_ASH = id(102)
const F_ROWAN = id(103)
const F_HAZEL_ALONE = id(104)

const GRAPH: TreeGraph = {
  treeVersion: 4,
  people: [
    { id: HAZEL, sex: 'female', name: 'Hazel Brightwater' },
    { id: OAK, sex: 'male', name: 'Oak Brightwater' },
    { id: ELM, sex: 'female', name: 'Elm Brightwater' },
    { id: BIRCH, sex: 'male', name: 'Birch Brightwater' },
    { id: ASH, sex: 'female', name: 'Ash Hale' },
    { id: HOLLY, sex: 'female', name: 'Holly Brightwater' },
    { id: ROWAN, sex: 'male', name: 'Rowan Quince' },
    { id: WILLOW, sex: 'female', name: 'Willow Quince' },
    { id: FERN, sex: 'male', name: 'Fern Brightwater' },
    { id: LONE, sex: 'unknown', name: 'Lone Sorrel' },
  ],
  families: [
    { id: F_PARENTS, partners: [OAK, ELM], children: [{ personId: HAZEL }, { personId: BIRCH }] },
    { id: F_OAK_ASH, partners: [OAK, ASH], children: [{ personId: HOLLY }] },
    { id: F_ROWAN, partners: [HAZEL, ROWAN], children: [{ personId: WILLOW }] },
    { id: F_HAZEL_ALONE, partners: [HAZEL], children: [{ personId: FERN }] },
  ],
}

/** The full family records, with what the graph leaves out. */
const FAMILIES: Record<string, Family> = Object.fromEntries(
  GRAPH.families.map((family) => [
    family.id,
    {
      id: family.id,
      partners: family.partners,
      children: family.children,
      notes: ['A note the graph leaves out.'],
      version: 3,
    },
  ]),
)

function meAs(role: Role): Me {
  return { userId: 'user-1', trees: [{ treeId: TREE, name: 'Brightwater Family', role }] }
}

/** An API for a member with the role given, whose graph gains whoever is saved. */
function relativeApi(role: Role, overrides: Partial<Api> = {}) {
  let added: { id: string; name: string } | undefined
  return fakeApi({
    fetchMe: () => Promise.resolve(meAs(role)),
    fetchGraph: () =>
      Promise.resolve(
        added
          ? {
              ...GRAPH,
              treeVersion: 5,
              people: [...GRAPH.people, { id: added.id, sex: 'female', name: added.name }],
            }
          : GRAPH,
      ),
    fetchPerson: (_token, _tree, personId) =>
      Promise.resolve({ id: personId, sex: 'unknown', names: [], version: 1 }),
    fetchFamily: (_token, _tree, familyId) => {
      const family = FAMILIES[familyId]
      return family ? Promise.resolve(family) : Promise.reject(new ApiError(404, 'gone'))
    },
    saveChanges: (_token, _tree, changes: Change[]) => {
      const [first] = changes
      if (first?.action === 'create' && first.type === 'person') {
        added = { id: first.record.id, name: 'Wren Brightwater' }
      }
      return Promise.resolve({ treeVersion: 5, records: [] })
    },
    ...overrides,
  })
}

function renderAt(path: string, api: ReturnType<typeof relativeApi>) {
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

const addPage = (of: string, as: string, family?: string) =>
  `/trees/${TREE}/people/new?of=${of}&as=${as}${family === undefined ? '' : `&family=${family}`}`

/** Fills in a given name and surname, then saves. */
async function nameAndSave(given = 'Wren', surname = 'Brightwater') {
  const name = await screen.findByRole('group', { name: 'Name' })
  fireEvent.change(within(name).getByRole('textbox', { name: 'Given names' }), {
    target: { value: given },
  })
  fireEvent.change(within(name).getByRole('textbox', { name: 'Surname' }), {
    target: { value: surname },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
}

/** The labels of the "Where they go" choices, in order, and which is chosen. */
async function choices() {
  const group = await screen.findByRole('radiogroup', { name: 'Where they go' })
  return within(group)
    .getAllByRole('radio')
    .map((radio) => {
      const label = radio.closest('label')?.textContent ?? ''
      return (radio as HTMLInputElement).checked ? `${label} (chosen)` : label
    })
}

/** The changes of the only save. */
async function savedChanges(api: ReturnType<typeof relativeApi>): Promise<Change[]> {
  await waitFor(() => {
    expect(api.saveChanges).toHaveBeenCalledTimes(1)
  })
  return api.saveChanges.mock.calls[0]?.[2] ?? []
}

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

describe('on the person page, in the Family section (#175)', () => {
  const family = () => screen.findByRole('region', { name: 'Family' })
  /** The add links in a part of the Family section, as [words, address]. */
  const addLinks = (within_: HTMLElement) =>
    within(within_)
      .queryAllByRole('link', { name: /^Add / })
      .map((link) => [link.textContent, link.getAttribute('href')])
  /** A subsection by its heading, such as Parents. */
  const part = async (heading: string) => {
    const title = within(await family()).getByRole('heading', { level: 3, name: heading })
    return title.closest('[data-family-part]') as HTMLElement
  }
  /** A partner's row, found by their link, or by the words standing in for a missing one. */
  const partnerRow = async (name: string) => {
    const partners = within(await family()).getByRole('list', { name: 'Partners and children' })
    return within(partners).getByText(name).closest('li[data-partner]') as HTMLElement
  }

  it.each<Role>(['owner', 'editor'])(
    'offers an %s each add link where that relative would appear',
    async (role) => {
      renderAt(`/trees/${TREE}/people/${HAZEL}`, relativeApi(role))
      await family()
      expect(addLinks(await part('Parents'))).toEqual([['Add a parent', addPage(HAZEL, 'parent')]])
      expect(addLinks(await partnerRow('Rowan Quince'))).toEqual([
        ['Add a child with Rowan Quince', addPage(HAZEL, 'child', F_ROWAN)],
      ])
      expect(addLinks(await partnerRow('Partner not recorded'))).toEqual([
        ['Add a child to this family', addPage(HAZEL, 'child', F_HAZEL_ALONE)],
      ])
      // After the partners: a new partner, or a child with someone not yet recorded.
      expect(addLinks(await part('Partners and children')).slice(-2)).toEqual([
        ['Add a partner', addPage(HAZEL, 'partner')],
        ['Add a child with someone else', addPage(HAZEL, 'child')],
      ])
      expect(addLinks(await part('Siblings'))).toEqual([
        ['Add a brother or sister', addPage(HAZEL, 'sibling')],
      ])
    },
  )

  it('no longer shows a row of add buttons at the top of the page', async () => {
    renderAt(`/trees/${TREE}/people/${HAZEL}`, relativeApi('editor'))
    await family()
    expect(screen.queryByRole('group', { name: 'Add a relative' })).toBeNull()
    expect(addLinks(document.body)).toEqual(addLinks(await family()))
  })

  it('puts an acorn beside each, hidden from screen readers (#178)', async () => {
    renderAt(`/trees/${TREE}/people/${HAZEL}`, relativeApi('editor'))
    const links = within(await family()).getAllByRole('link', { name: /^Add / })
    expect(links).toHaveLength(6)
    for (const link of links) {
      expect(link.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
    }
  })

  it('offers someone with no family recorded a place to add each kind', async () => {
    renderAt(`/trees/${TREE}/people/${LONE}`, relativeApi('editor'))
    await family()
    expect(addLinks(await part('Parents'))).toEqual([['Add a parent', addPage(LONE, 'parent')]])
    expect(addLinks(await part('Partners and children'))).toEqual([
      ['Add a partner', addPage(LONE, 'partner')],
      ['Add a child', addPage(LONE, 'child')],
    ])
    expect(addLinks(await part('Siblings'))).toEqual([
      ['Add a brother or sister', addPage(LONE, 'sibling')],
    ])
    expect(within(await family()).queryByText('No family recorded.')).toBeNull()
  })

  it('opens the add page with the family chosen, from Add a child with a partner', async () => {
    renderAt(`/trees/${TREE}/people/${HAZEL}`, relativeApi('editor'))
    fireEvent.click(
      within(await partnerRow('Rowan Quince')).getByRole('link', {
        name: 'Add a child with Rowan Quince',
      }),
    )
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Add a child of Hazel Brightwater' }),
    ).toBeDefined()
    expect((await choices()).filter((choice) => choice.endsWith('(chosen)'))).toEqual([
      'With Rowan Quince (chosen)',
    ])
  })

  it('offers a viewer none, and says when no family is recorded', async () => {
    renderAt(`/trees/${TREE}/people/${HAZEL}`, relativeApi('viewer'))
    await screen.findByRole('link', { name: 'Show in tree' })
    expect(addLinks(await family())).toEqual([])
    cleanup()
    renderAt(`/trees/${TREE}/people/${LONE}`, relativeApi('viewer'))
    expect(await within(await family()).findByText('No family recorded.')).toBeDefined()
    expect(within(await family()).queryAllByRole('heading', { level: 3 })).toEqual([])
  })
})

describe('the add relative page', () => {
  it('is for owners and editors only', async () => {
    renderAt(addPage(HAZEL, 'child'), relativeApi('viewer'))
    expect(
      await screen.findByText('Only editors and owners can add people to this tree.'),
    ).toBeDefined()
    expect(screen.queryByRole('group', { name: 'Name' })).toBeNull()
  })

  it('says when no one in the tree has that address', async () => {
    renderAt(addPage(id(99), 'child'), relativeApi('editor'))
    expect(await screen.findByRole('heading', { level: 1, name: 'Person not found' })).toBeDefined()
  })

  it('names who they are added to, with a title that names neither', async () => {
    renderAt(addPage(HAZEL, 'sibling'), relativeApi('editor'))
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Add a brother or sister of Hazel Brightwater',
      }),
    ).toBeDefined()
    await waitFor(() => {
      expect(document.title).toBe('Add a relative · Example Family Tree')
    })
    expect(screen.getByRole('link', { name: 'Cancel' }).getAttribute('href')).toBe(
      `/trees/${TREE}/people/${HAZEL}`,
    )
  })

  describe('where they go', () => {
    it('offers a parent the place beside a parent, or a family of their own', async () => {
      renderAt(addPage(FERN, 'parent'), relativeApi('editor'))
      expect(await choices()).toEqual([
        'Alongside Hazel Brightwater (chosen)',
        'In a family of their own, such as for an adoptive or step parent',
      ])
    })

    it('offers a partner the families with no other parent, or none', async () => {
      renderAt(addPage(HAZEL, 'partner'), relativeApi('editor'))
      expect(await choices()).toEqual([
        'As the other parent of Fern Brightwater (chosen)',
        'With no children yet',
      ])
    })

    it("offers a child each partner's family, or no other parent", async () => {
      renderAt(addPage(HAZEL, 'child'), relativeApi('editor'))
      expect(await choices()).toEqual([
        'With Rowan Quince (chosen)',
        'With no other parent recorded',
      ])
    })

    it('offers a brother or sister full and half families', async () => {
      renderAt(addPage(HAZEL, 'sibling'), relativeApi('editor'))
      expect(await choices()).toEqual([
        'A child of Oak Brightwater and Elm Brightwater (chosen)',
        'A child of Oak Brightwater and Ash Hale (half brother or sister)',
        'A child of Oak Brightwater, other parent not recorded (half brother or sister)',
        'A child of Elm Brightwater, other parent not recorded (half brother or sister)',
      ])
    })

    it('chooses the family in the address, as the tree view gives it', async () => {
      renderAt(addPage(HAZEL, 'child', F_HAZEL_ALONE), relativeApi('editor'))
      expect(await choices()).toEqual([
        'With Rowan Quince',
        'With no other parent recorded (chosen)',
      ])
    })

    it('asks nothing when there is only one place, and says where', async () => {
      renderAt(addPage(HAZEL, 'parent'), relativeApi('editor'))
      expect(
        await screen.findByText(
          'Hazel Brightwater already has two parents recorded, so this parent will be in a family of their own, such as for an adoptive or step parent.',
        ),
      ).toBeDefined()
      expect(screen.queryByRole('radiogroup')).toBeNull()
    })
  })

  describe('saving', () => {
    it('adds a child to the chosen family in one request, keeping the family as it was', async () => {
      const api = relativeApi('editor')
      const { history } = renderAt(addPage(HAZEL, 'child'), api)
      fireEvent.click(await screen.findByRole('radio', { name: 'With no other parent recorded' }))
      await nameAndSave()

      const changes = await savedChanges(api)
      expect(api.fetchFamily).toHaveBeenCalledWith(TOKEN, TREE, F_HAZEL_ALONE)
      const [person, family] = changes
      if (person?.action !== 'create' || person.type !== 'person') throw new Error('no person')
      expect(changes).toHaveLength(2)
      expect(person.record).toEqual({
        id: expect.stringMatching(UUID) as unknown,
        sex: 'unknown',
        names: [{ given: 'Wren', surname: 'Brightwater' }],
      })
      expect(family).toEqual({
        action: 'update',
        type: 'family',
        version: 3,
        record: {
          id: F_HAZEL_ALONE,
          partners: [HAZEL],
          children: [{ personId: FERN }, { personId: person.record.id }],
          notes: ['A note the graph leaves out.'],
        },
      })

      // Then the tree opens on them, saying so.
      expect(await screen.findByText('Wren Brightwater is in the tree.')).toBeDefined()
      expect(history.location.pathname).toBe(`/trees/${TREE}`)
      expect(new URLSearchParams(history.location.search).get('person')).toMatch(UUID)
      expect(api.fetchGraph).toHaveBeenCalledTimes(2)
    })

    it('starts a family for a parent when both are recorded', async () => {
      const api = relativeApi('editor')
      renderAt(addPage(HAZEL, 'parent'), api)
      await nameAndSave('Wren', 'Hale')
      const [person, family] = await savedChanges(api)
      if (person?.action !== 'create' || person.type !== 'person') throw new Error('no person')
      expect(family).toEqual({
        action: 'create',
        type: 'family',
        record: {
          id: expect.stringMatching(UUID) as unknown,
          partners: [person.record.id],
          children: [{ personId: HAZEL }],
        },
      })
      expect(api.fetchFamily).not.toHaveBeenCalled()
    })

    it('starts a family with no parents for the brother or sister of someone with none', async () => {
      const api = relativeApi('editor')
      renderAt(addPage(LONE, 'sibling'), api)
      await nameAndSave('Wren', 'Sorrel')
      const [person, family] = await savedChanges(api)
      if (person?.action !== 'create' || person.type !== 'person') throw new Error('no person')
      expect(family).toMatchObject({
        action: 'create',
        type: 'family',
        record: { partners: [], children: [{ personId: LONE }, { personId: person.record.id }] },
      })
    })

    it('explains when someone else changed the family first, and keeps what was typed', async () => {
      const api = relativeApi('editor', {
        saveChanges: () => Promise.reject(new ApiError(409, 'conflict', 'conflict')),
      })
      renderAt(addPage(HAZEL, 'child'), api)
      await nameAndSave()
      expect((await screen.findByRole('alert')).textContent).toBe(
        'Someone else changed this family just now. Check where they go, then save again.',
      )
      expect(
        within(screen.getByRole('group', { name: 'Name' })).getByRole<HTMLInputElement>('textbox', {
          name: 'Given names',
        }).value,
      ).toBe('Wren')
      await waitFor(() => {
        expect(api.fetchGraph).toHaveBeenCalledTimes(2)
      })
    })

    it('saves nothing when the chosen family has filled up meanwhile', async () => {
      const api = relativeApi('editor', {
        fetchFamily: () =>
          Promise.resolve({ ...FAMILIES[F_HAZEL_ALONE], partners: [HAZEL, ROWAN] } as Family),
      })
      renderAt(addPage(HAZEL, 'partner'), api)
      await nameAndSave('Wren', 'Hale')
      expect((await screen.findByRole('alert')).textContent).toBe(
        'Someone else changed this family just now. Check where they go, then save again.',
      )
      expect(api.saveChanges).not.toHaveBeenCalled()
    })

    it('explains when the tree is busy', async () => {
      const api = relativeApi('editor', {
        saveChanges: () => Promise.reject(new ApiError(409, 'busy', 'import_in_progress')),
      })
      renderAt(addPage(HAZEL, 'partner'), api)
      await nameAndSave('Wren', 'Hale')
      expect((await screen.findByRole('alert')).textContent).toBe(
        'The tree is busy with an import. Try again when it has finished.',
      )
    })
  })
})
