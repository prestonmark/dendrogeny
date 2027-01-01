import {
  parseDate,
  parseTypedDate,
  type Change,
  type Family,
  type Me,
  type Person,
  type Role,
  type TreeGraph,
} from '@dendrogeny/domain'
import { createMemoryHistory } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type Api } from '../api.ts'
import { App } from '../App.tsx'
import type { AuthClient } from '../auth/auth-client.ts'
import { createQueryClient } from '../query-client.ts'
import { fakeApi } from '../testing/fake-api.ts'

// Editing and deleting a person (#90), in the whole app. Made-up people.

const TREE = 'tree-a'
const TOKEN = 'access-token-1'
const id = (n: number) => `99999999-9999-4999-8999-${String(n).padStart(12, '0')}`
const HAZEL = id(1)
const OAK = id(2)
const ELM = id(3)
const BIRCH = id(4)
const ROWAN = id(5)
const WILLOW = id(6)
const F_PARENTS = id(101)
const F_ROWAN = id(102)
const F_ALONE = id(103)
const SOURCE = id(201)

const GRAPH: TreeGraph = {
  treeVersion: 5,
  people: [
    { id: HAZEL, sex: 'female', name: 'Hazel Brightwater' },
    { id: OAK, sex: 'male', name: 'Oak Brightwater' },
    { id: ELM, sex: 'female', name: 'Elm Brightwater' },
    { id: BIRCH, sex: 'male', name: 'Birch Brightwater' },
    { id: ROWAN, sex: 'male', name: 'Rowan Quince' },
    { id: WILLOW, sex: 'female', name: 'Willow Quince' },
  ],
  families: [
    { id: F_PARENTS, partners: [OAK, ELM], children: [{ personId: HAZEL }, { personId: BIRCH }] },
    { id: F_ROWAN, partners: [HAZEL, ROWAN], children: [{ personId: WILLOW }] },
    { id: F_ALONE, partners: [HAZEL], children: [] },
  ],
}

const HAZEL_CONTENT: Omit<Person, 'version'> = {
  id: HAZEL,
  gedcomId: 'I1',
  sex: 'female',
  names: [
    {
      given: 'Hazel',
      surname: 'Brightwater',
      citations: [{ sourceId: SOURCE, page: 'folio 2' }],
    },
  ],
  events: [
    {
      type: 'birth',
      date: parseDate('MAR 1850').date,
      place: { name: 'Little Fenwick' },
      citations: [{ sourceId: SOURCE, page: 'Baptisms 1850' }],
    },
    { type: 'residence', place: { name: 'Mossbury' } },
  ],
  notes: ['Kept the village records.'],
  // Chosen on a page of its own (#240), so editing must leave it alone.
  mainPhoto: { fileId: id(301), size: 30_000, mediaId: id(302) },
  raw: [{ tag: '_UID', value: 'RAW-VALUE', children: [] }],
}

const HAZEL_RECORD: Person = { ...HAZEL_CONTENT, version: 2 }

function family(familyId: string): Family {
  const found = GRAPH.families.find((each) => each.id === familyId)
  if (!found) throw new Error('no such family')
  return { id: familyId, partners: found.partners, children: found.children, version: 1 }
}

function meAs(role: Role, extra: { homePersonId?: string; personId?: string } = {}): Me {
  return {
    userId: 'user-1',
    trees: [{ treeId: TREE, name: 'Brightwater Family', role, ...extra }],
  }
}

/** An API for a member with the role given, whose graph loses whoever is deleted. */
function personApi(role: Role, overrides: Partial<Api> = {}, me = meAs(role)) {
  let deleted = false
  return fakeApi({
    fetchMe: () => Promise.resolve(me),
    fetchGraph: () =>
      Promise.resolve(
        deleted
          ? {
              treeVersion: 6,
              people: GRAPH.people.filter((person) => person.id !== HAZEL),
              families: [],
            }
          : GRAPH,
      ),
    fetchPerson: () => Promise.resolve(HAZEL_RECORD),
    fetchFamily: (_token, _tree, familyId) => Promise.resolve(family(familyId)),
    fetchSource: () =>
      Promise.resolve({ id: SOURCE, title: 'Parish register of Little Fenwick', version: 1 }),
    saveChanges: (_token, _tree, changes: Change[]) => {
      if (changes.some((change) => change.action === 'delete')) deleted = true
      return Promise.resolve({ treeVersion: 6, records: [] })
    },
    ...overrides,
  })
}

function renderAt(path: string, api: ReturnType<typeof personApi>) {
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

const PERSON_PAGE = `/trees/${TREE}/people/${HAZEL}`
const EDIT_PAGE = `${PERSON_PAGE}/edit`

const textbox = async (groupName: string, label: string) =>
  within(await screen.findByRole('group', { name: groupName })).getByRole<HTMLInputElement>(
    'textbox',
    { name: label },
  )
const type = async (groupName: string, label: string, value: string) => {
  fireEvent.change(await textbox(groupName, label), { target: { value } })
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

/** Opens the person page's More menu (#176). */
async function openMore() {
  fireEvent.click(await screen.findByRole('button', { name: 'More' }))
  return screen.getByRole('list', { name: 'More actions' })
}

describe('on the person page', () => {
  it.each<Role>(['owner', 'editor'])('offers an %s Edit, and Delete under More', async (role) => {
    renderAt(PERSON_PAGE, personApi(role))
    await screen.findByRole('heading', { level: 1, name: 'Hazel Brightwater' })
    expect((await screen.findByRole('link', { name: 'Edit' })).getAttribute('href')).toBe(EDIT_PAGE)
    expect(within(await openMore()).getByRole('button', { name: 'Delete' })).toBeDefined()
  })

  it('offers a viewer neither', async () => {
    renderAt(PERSON_PAGE, personApi('viewer'))
    await screen.findByRole('heading', { level: 1, name: 'Hazel Brightwater' })
    await screen.findByRole('link', { name: 'Show in tree' })
    expect(screen.queryByRole('link', { name: 'Edit' })).toBeNull()
    expect(within(await openMore()).queryByRole('button', { name: 'Delete' })).toBeNull()
  })
})

describe('editing', () => {
  it('is for owners and editors only', async () => {
    renderAt(EDIT_PAGE, personApi('viewer'))
    expect(
      await screen.findByText('Only editors and owners can edit people in this tree.'),
    ).toBeDefined()
    expect(screen.queryByRole('group', { name: 'Name' })).toBeNull()
  })

  it('says when no one in the tree has that address', async () => {
    renderAt(`/trees/${TREE}/people/${id(99)}/edit`, personApi('editor'))
    expect(await screen.findByRole('heading', { level: 1, name: 'Person not found' })).toBeDefined()
  })

  it('fills the form from the person, with a title that names the page, not them', async () => {
    renderAt(EDIT_PAGE, personApi('editor'))
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Edit Hazel Brightwater' }),
    ).toBeDefined()
    expect(document.title).toBe('Edit a person · Example Family Tree')
    expect((await textbox('Name', 'Given names')).value).toBe('Hazel')
    expect((await textbox('Birth', 'Date')).value).toBe('MAR 1850')
    expect((await textbox('Birth', 'Place')).value).toBe('Little Fenwick')
    const event = await screen.findByRole('group', { name: 'Event 1' })
    expect(
      within(event).getByRole<HTMLSelectElement>('combobox', { name: 'Kind of event' }).value,
    ).toBe('residence')
    expect((await textbox('Event 1', 'Place')).value).toBe('Mossbury')
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Note 1' }).value).toBe(
      'Kept the village records.',
    )
    expect(screen.getByRole('link', { name: 'Cancel' }).getAttribute('href')).toBe(PERSON_PAGE)
  })

  it('adds and removes events and notes', async () => {
    renderAt(EDIT_PAGE, personApi('editor'))
    fireEvent.click(await screen.findByRole('button', { name: 'Add an event' }))
    const second = await screen.findByRole('group', { name: 'Event 2' })
    fireEvent.change(within(second).getByRole('combobox', { name: 'Kind of event' }), {
      target: { value: 'custom' },
    })
    expect(within(second).getByRole('textbox', { name: 'Name of event' })).toBeDefined()
    fireEvent.click(within(second).getByRole('button', { name: 'Remove event 2' }))
    expect(screen.queryByRole('group', { name: 'Event 2' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Add a note' }))
    expect(screen.getByRole('textbox', { name: 'Note 2' })).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Remove note 2' }))
    expect(screen.queryByRole('textbox', { name: 'Note 2' })).toBeNull()
  })

  it("saves the whole record at the version it started from, keeping what the form doesn't show", async () => {
    const api = personApi('editor')
    const { history } = renderAt(EDIT_PAGE, api)
    await type('Name', 'Given names', 'Hazel Ann')
    await type('Birth', 'Date', 'March 12, 1850')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(api.saveChanges).toHaveBeenCalledTimes(1)
    })
    const events = HAZEL_RECORD.events ?? []
    expect(api.saveChanges).toHaveBeenCalledWith(TOKEN, TREE, [
      {
        action: 'update',
        type: 'person',
        version: 2,
        record: {
          ...HAZEL_CONTENT,
          names: [{ ...HAZEL_RECORD.names[0], given: 'Hazel Ann' }],
          events: [
            { ...events[0], type: 'birth', date: parseTypedDate('March 12, 1850').date },
            events[1],
          ],
        },
      },
    ])
    expect(await screen.findByText('Your changes are saved.')).toBeDefined()
    expect(history.location.pathname).toBe(PERSON_PAGE)
  })

  it('explains a conflict, shows the latest, keeps what was typed, and saves over it next time', async () => {
    const latest: Person = {
      ...HAZEL_RECORD,
      names: [{ given: 'Hazelle', surname: 'Brightwater' }],
      version: 3,
    }
    let fetches = 0
    const saveChanges = vi
      .fn<Api['saveChanges']>()
      .mockRejectedValueOnce(new ApiError(409, 'conflict', 'conflict'))
      .mockResolvedValue({ treeVersion: 7, records: [] })
    const api = personApi('editor', {
      fetchPerson: () => Promise.resolve(fetches++ === 0 ? HAZEL_RECORD : latest),
      saveChanges,
    })
    renderAt(EDIT_PAGE, api)
    await type('Name', 'Given names', 'Hazel Ann')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe(
      'Someone else changed this person while you were editing. Your changes are still in the form. Check the latest version below, then save again to replace it.',
    )
    const region = await screen.findByRole('region', { name: 'The latest version' })
    expect(within(region).getByText('Hazelle Brightwater')).toBeDefined()
    expect((await textbox('Name', 'Given names')).value).toBe('Hazel Ann')

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => {
      expect(saveChanges).toHaveBeenCalledTimes(2)
    })
    expect(saveChanges.mock.calls[1]?.[2]).toMatchObject([{ action: 'update', version: 3 }])
  })

  it('says when someone else deleted the person meanwhile, and saves nothing more', async () => {
    let fetches = 0
    const api = personApi('editor', {
      fetchPerson: () =>
        fetches++ === 0
          ? Promise.resolve(HAZEL_RECORD)
          : Promise.reject(new ApiError(404, 'gone', 'not_found')),
      saveChanges: () => Promise.reject(new ApiError(409, 'conflict', 'conflict')),
    })
    renderAt(EDIT_PAGE, api)
    await type('Name', 'Given names', 'Hazel Ann')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect((await screen.findByRole('alert')).textContent).toBe(
      "Someone else deleted this person while you were editing, so your changes can't be saved.",
    )
    expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByRole('link', { name: 'Back to the tree' }).getAttribute('href')).toBe(
      `/trees/${TREE}`,
    )
  })

  it('explains when the tree is busy, and keeps what was typed', async () => {
    const api = personApi('editor', {
      saveChanges: () => Promise.reject(new ApiError(409, 'busy', 'clear_in_progress')),
    })
    renderAt(EDIT_PAGE, api)
    await type('Name', 'Given names', 'Hazel Ann')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The tree is being cleared. Try again when it has finished.',
    )
    expect((await textbox('Name', 'Given names')).value).toBe('Hazel Ann')
  })
})

describe('deleting', () => {
  async function openDelete(api: ReturnType<typeof personApi>) {
    const rendered = renderAt(PERSON_PAGE, api)
    await screen.findByRole('heading', { level: 1, name: 'Hazel Brightwater' })
    fireEvent.click(within(await openMore()).getByRole('button', { name: 'Delete' }))
    return {
      ...rendered,
      dialog: await screen.findByRole('dialog', { name: 'Delete Hazel Brightwater?' }),
    }
  }

  it('first shows what else changes', async () => {
    const { dialog } = await openDelete(
      personApi('owner', {}, meAs('owner', { homePersonId: HAZEL, personId: HAZEL })),
    )
    expect(
      within(dialog)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([
      'They leave their family with Rowan Quince and Willow Quince.',
      "They're no longer a child of Oak Brightwater and Elm Brightwater.",
      'A family with no one else in it is deleted.',
      "They're the tree's home person, so the tree will have none until an owner chooses one.",
      'You said this is you, so that link goes.',
      'Anyone else who said this is them loses that link.',
    ])
  })

  it('leaves out the home person and your own link when they are neither', async () => {
    const { dialog } = await openDelete(personApi('editor'))
    const items = within(dialog)
      .getAllByRole('listitem')
      .map((item) => item.textContent)
    expect(items).not.toContain(
      "They're the tree's home person, so the tree will have none until an owner chooses one.",
    )
    expect(items).not.toContain('You said this is you, so that link goes.')
  })

  it('closes without deleting when cancelled', async () => {
    const api = personApi('editor')
    const { dialog } = await openDelete(api)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.saveChanges).not.toHaveBeenCalled()
  })

  it('deletes the person at the version loaded, then opens the tree, saying so', async () => {
    const api = personApi('editor')
    const { dialog, history } = await openDelete(api)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete Hazel Brightwater' }))

    await waitFor(() => {
      expect(api.saveChanges).toHaveBeenCalledWith(TOKEN, TREE, [
        { action: 'delete', type: 'person', id: HAZEL, version: 2 },
      ])
    })
    expect(await screen.findByText('Hazel Brightwater has been deleted.')).toBeDefined()
    expect(history.location.pathname).toBe(`/trees/${TREE}`)
  })

  it('explains a conflict, without deleting', async () => {
    const api = personApi('editor', {
      saveChanges: () => Promise.reject(new ApiError(409, 'conflict', 'conflict')),
    })
    const { dialog } = await openDelete(api)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete Hazel Brightwater' }))
    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'Someone else changed this person just now. Check their page, then delete them again if you still want to.',
    )
  })

  it.each([
    ['import_in_progress', 'The tree is busy with an import. Try again when it has finished.'],
    ['clone_in_progress', 'The tree is still being copied. Try again when it has finished.'],
  ])('explains when the tree is busy (%s)', async (code, message) => {
    const api = personApi('editor', {
      saveChanges: () => Promise.reject(new ApiError(409, 'busy', code)),
    })
    const { dialog } = await openDelete(api)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete Hazel Brightwater' }))
    expect((await within(dialog).findByRole('alert')).textContent).toBe(message)
  })
})
