import type { Change, Family, Me, Role, TreeGraph } from '@dendrogeny/domain'
import { createMemoryHistory } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type Api } from '../api.ts'
import { App } from '../App.tsx'
import type { AuthClient } from '../auth/auth-client.ts'
import { createQueryClient } from '../query-client.ts'
import { fakeApi } from '../testing/fake-api.ts'

// Linking people already in the tree, unlinking them, and how each child relates to each
// parent (#92), in the whole app. Made-up people.

const TREE = 'tree-a'
const TOKEN = 'access-token-1'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const id = (n: number) => `29292929-2929-4292-8292-${String(n).padStart(12, '0')}`
const HAZEL = id(1)
const OAK = id(2)
const ELM = id(3)
const BIRCH = id(4)
const ROWAN = id(5)
const WILLOW = id(6)
const FERN = id(7)
const LONE = id(8)
const F_PARENTS = id(101)
const F_ROWAN = id(102)
const F_HAZEL_ALONE = id(103)

const GRAPH: TreeGraph = {
  treeVersion: 4,
  people: [
    { id: HAZEL, sex: 'female', name: 'Hazel Brightwater' },
    { id: OAK, sex: 'male', name: 'Oak Brightwater' },
    { id: ELM, sex: 'female', name: 'Elm Brightwater' },
    { id: BIRCH, sex: 'male', name: 'Birch Brightwater' },
    { id: ROWAN, sex: 'male', name: 'Rowan Quince' },
    { id: WILLOW, sex: 'female', name: 'Willow Quince' },
    { id: FERN, sex: 'male', name: 'Fern Brightwater' },
    { id: LONE, sex: 'unknown', name: 'Lone Sorrel' },
  ],
  families: [
    { id: F_PARENTS, partners: [OAK, ELM], children: [{ personId: HAZEL }, { personId: BIRCH }] },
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

function linksApi(role: Role, overrides: Partial<Api> = {}) {
  return fakeApi({
    fetchMe: () => Promise.resolve(meAs(role)),
    fetchGraph: () => Promise.resolve(GRAPH),
    fetchPerson: (_token, _tree, personId) =>
      Promise.resolve({ id: personId, sex: 'unknown', names: [], version: 1 }),
    fetchFamily: (_token, _tree, familyId) => {
      const family = FAMILIES[familyId]
      return family ? Promise.resolve(family) : Promise.reject(new ApiError(404, 'gone'))
    },
    saveChanges: () => Promise.resolve({ treeVersion: 5, records: [] }),
    ...overrides,
  })
}

function renderAt(path: string, api: ReturnType<typeof linksApi>) {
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

const LINKS_PAGE = `/trees/${TREE}/people/${HAZEL}/family`

/** Links someone: the kind of relative, then the person, chosen with the search box. */
async function choose(kind: string, search: string) {
  const kinds = await screen.findByRole('group', { name: "How they're related" })
  fireEvent.click(within(kinds).getByRole('radio', { name: kind }))
  const box = screen.getByRole('combobox', { name: 'Person' })
  box.focus()
  fireEvent.change(box, { target: { value: search } })
  fireEvent.keyDown(box, { key: 'Enter' })
}

/** A family's card on the page, by its heading. */
const card = (name: string) => screen.findByRole('region', { name })

/** The changes of the only save. */
async function savedChanges(api: ReturnType<typeof linksApi>): Promise<Change[]> {
  await waitFor(() => {
    expect(api.saveChanges).toHaveBeenCalledTimes(1)
  })
  return api.saveChanges.mock.calls[0]?.[2] ?? []
}

beforeEach(() => {
  // The tree view checks for reduced motion; jsdom has no modal dialogs.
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

describe('on the person page', () => {
  // Under the person page's More menu (#176).
  const openMore = async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'More' }))
    return screen.getByRole('list', { name: 'More actions' })
  }

  it.each<Role>(['owner', 'editor'])('offers an %s the family links', async (role) => {
    renderAt(`/trees/${TREE}/people/${HAZEL}`, linksApi(role))
    expect(
      within(await openMore())
        .getByRole('link', { name: 'Family links' })
        .getAttribute('href'),
    ).toBe(LINKS_PAGE)
  })

  it('offers a viewer no link or unlink controls', async () => {
    renderAt(`/trees/${TREE}/people/${HAZEL}`, linksApi('viewer'))
    await screen.findByRole('link', { name: 'Show in tree' })
    expect(within(await openMore()).queryByRole('link', { name: 'Family links' })).toBeNull()
  })
})

describe('the family links page', () => {
  it('is for owners and editors only', async () => {
    renderAt(LINKS_PAGE, linksApi('viewer'))
    expect(
      await screen.findByText('Only editors and owners can change family links in this tree.'),
    ).toBeDefined()
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull()
  })

  it('names the person, with a title that names the page, and a card for each family', async () => {
    renderAt(LINKS_PAGE, linksApi('editor'))
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Family links for Hazel Brightwater' }),
    ).toBeDefined()
    expect(document.title).toBe('Family links · Example Family Tree')
    expect(await card('Child of Oak Brightwater and Elm Brightwater')).toBeDefined()
    expect(await card('Partner of Rowan Quince')).toBeDefined()
    expect(await card('Parent, with no partner recorded')).toBeDefined()
    expect(screen.getByRole('link', { name: 'Back to their page' }).getAttribute('href')).toBe(
      `/trees/${TREE}/people/${HAZEL}`,
    )
  })

  describe('linking someone already in the tree', () => {
    it('starts a family with them as a parent, in one request', async () => {
      const api = linksApi('editor')
      renderAt(LINKS_PAGE, api)
      await choose('Parent', 'lone')
      // Both parents are recorded, so there is only one place.
      expect(screen.queryByRole('radiogroup', { name: 'Where they go' })).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Link' }))

      expect(await savedChanges(api)).toEqual([
        {
          action: 'create',
          type: 'family',
          record: {
            id: expect.stringMatching(UUID) as unknown,
            partners: [LONE],
            children: [{ personId: HAZEL }],
          },
        },
      ])
      expect(
        await screen.findByText("Lone Sorrel is now linked as Hazel Brightwater's parent."),
      ).toBeDefined()
      expect(api.fetchGraph).toHaveBeenCalledTimes(2)
    })

    it('joins the chosen family, with its whole record at its version', async () => {
      const api = linksApi('editor')
      renderAt(LINKS_PAGE, api)
      await choose('Partner', 'lone')
      const where = await screen.findByRole('radiogroup', { name: 'Where they go' })
      fireEvent.click(
        within(where).getByRole('radio', { name: 'As the other parent of Fern Brightwater' }),
      )
      fireEvent.click(screen.getByRole('button', { name: 'Link' }))

      expect(await savedChanges(api)).toEqual([
        {
          action: 'update',
          type: 'family',
          version: 3,
          record: {
            id: F_HAZEL_ALONE,
            partners: [HAZEL, LONE],
            children: [{ personId: FERN }],
            notes: ['A note the graph leaves out.'],
          },
        },
      ])
    })

    it('refuses a link that would make someone their own ancestor, saving nothing', async () => {
      const api = linksApi('editor')
      renderAt(LINKS_PAGE, api)
      await choose('Child', 'oak')
      fireEvent.click(screen.getByRole('button', { name: 'Link' }))
      expect((await screen.findByRole('alert')).textContent).toBe(
        "That would make Oak Brightwater their own ancestor, so they can't be linked that way.",
      )
      expect(api.saveChanges).not.toHaveBeenCalled()
    })

    it('says when they are already related that way', async () => {
      renderAt(LINKS_PAGE, linksApi('editor'))
      await choose('Child', 'willow')
      expect(
        await screen.findByText("Willow Quince is already Hazel Brightwater's child."),
      ).toBeDefined()
      expect(screen.getByRole('button', { name: 'Link' }).hasAttribute('disabled')).toBe(true)
    })

    it('asks for someone other than the person themselves', async () => {
      renderAt(LINKS_PAGE, linksApi('editor'))
      await choose('Brother or sister', 'hazel')
      expect(await screen.findByText('Choose someone other than Hazel Brightwater.')).toBeDefined()
      expect(screen.getByRole('button', { name: 'Link' }).hasAttribute('disabled')).toBe(true)
    })
  })

  describe('how a child relates to each parent', () => {
    it('saves the relationships in a family as one change', async () => {
      const api = linksApi('editor')
      renderAt(LINKS_PAGE, api)
      const parents = await card('Child of Oak Brightwater and Elm Brightwater')
      const toOak = within(parents).getByRole<HTMLSelectElement>('combobox', {
        name: "Hazel Brightwater is Oak Brightwater's",
      })
      expect(toOak.value).toBe('birth')
      expect(
        within(parents)
          .getByRole('button', { name: 'Save relationships' })
          .hasAttribute('disabled'),
      ).toBe(true)
      fireEvent.change(toOak, { target: { value: 'adopted' } })
      fireEvent.click(within(parents).getByRole('button', { name: 'Save relationships' }))

      expect(await savedChanges(api)).toEqual([
        {
          action: 'update',
          type: 'family',
          version: 3,
          record: {
            id: F_PARENTS,
            partners: [OAK, ELM],
            children: [
              { personId: HAZEL, relationships: { [OAK]: 'adopted' } },
              { personId: BIRCH },
            ],
            notes: ['A note the graph leaves out.'],
          },
        },
      ])
      expect(await screen.findByText('The relationships are saved.')).toBeDefined()
    })

    it("offers the person's children in their families too", async () => {
      renderAt(LINKS_PAGE, linksApi('editor'))
      const rowan = await card('Partner of Rowan Quince')
      const select = within(rowan).getByRole<HTMLSelectElement>('combobox', {
        name: "Willow Quince is Hazel Brightwater's",
      })
      expect([...select.options].map((option) => option.textContent)).toEqual([
        'birth child',
        'adopted child',
        'stepchild',
        'foster child',
        'child in another way',
        'child, not known how',
      ])
    })
  })

  describe('removing a link', () => {
    it('takes the person out of a family as a partner, after saying what changes', async () => {
      const api = linksApi('editor')
      renderAt(LINKS_PAGE, api)
      fireEvent.click(
        within(await card('Partner of Rowan Quince')).getByRole('button', {
          name: 'Remove Hazel Brightwater from this family',
        }),
      )
      const dialog = await screen.findByRole('dialog', {
        name: 'Remove Hazel Brightwater from this family?',
      })
      expect(dialog.textContent).toContain(
        "Hazel Brightwater will no longer be Rowan Quince's partner, or a parent of Willow Quince.",
      )
      fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))

      expect(await savedChanges(api)).toEqual([
        {
          action: 'update',
          type: 'family',
          version: 3,
          record: {
            id: F_ROWAN,
            partners: [ROWAN],
            children: [{ personId: WILLOW }],
            notes: ['A note the graph leaves out.'],
          },
        },
      ])
      expect(
        await screen.findByText('Hazel Brightwater is no longer in that family.'),
      ).toBeDefined()
    })

    it('removes a family that would link no one', async () => {
      const api = linksApi('editor')
      renderAt(LINKS_PAGE, api)
      fireEvent.click(
        within(await card('Parent, with no partner recorded')).getByRole('button', {
          name: 'Remove Fern Brightwater from this family',
        }),
      )
      const dialog = await screen.findByRole('dialog', {
        name: 'Remove Fern Brightwater from this family?',
      })
      expect(dialog.textContent).toContain(
        'Fern Brightwater will no longer be a child of Hazel Brightwater.',
      )
      expect(dialog.textContent).toContain(
        'No one else would be linked by it, so the family is removed.',
      )
      fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))
      expect(await savedChanges(api)).toEqual([
        { action: 'delete', type: 'family', id: F_HAZEL_ALONE, version: 3 },
      ])
    })

    it('closes without removing anything when cancelled', async () => {
      const api = linksApi('editor')
      renderAt(LINKS_PAGE, api)
      fireEvent.click(
        within(await card('Child of Oak Brightwater and Elm Brightwater')).getByRole('button', {
          name: 'Remove Hazel Brightwater from this family',
        }),
      )
      const dialog = await screen.findByRole('dialog')
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(api.saveChanges).not.toHaveBeenCalled()
    })
  })

  describe('when saving fails', () => {
    it('explains a conflict, and fetches the tree again', async () => {
      const api = linksApi('editor', {
        saveChanges: () => Promise.reject(new ApiError(409, 'conflict', 'conflict')),
      })
      renderAt(LINKS_PAGE, api)
      const parents = await card('Child of Oak Brightwater and Elm Brightwater')
      fireEvent.change(
        within(parents).getByRole('combobox', { name: "Hazel Brightwater is Elm Brightwater's" }),
        { target: { value: 'step' } },
      )
      fireEvent.click(within(parents).getByRole('button', { name: 'Save relationships' }))
      expect((await screen.findByRole('alert')).textContent).toBe(
        'Someone else changed this family just now. Check the links, then try again.',
      )
      await waitFor(() => {
        expect(api.fetchGraph).toHaveBeenCalledTimes(2)
      })
    })

    it('explains when the tree is busy', async () => {
      const api = linksApi('editor', {
        saveChanges: () => Promise.reject(new ApiError(409, 'busy', 'clear_in_progress')),
      })
      renderAt(LINKS_PAGE, api)
      await choose('Parent', 'lone')
      fireEvent.click(screen.getByRole('button', { name: 'Link' }))
      expect((await screen.findByRole('alert')).textContent).toBe(
        'The tree is being cleared. Try again when it has finished.',
      )
    })
  })
})
