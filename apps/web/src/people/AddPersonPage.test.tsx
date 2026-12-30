import {
  parseTypedDate,
  type Change,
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
import { fakeApi, inTurn } from '../testing/fake-api.ts'

// Starting a tree from scratch (#89): the empty tree's page and the form for the first person.

const TREE = 'tree-a'
const TOKEN = 'access-token-1'
const EMPTY: TreeGraph = { treeVersion: 0, people: [], families: [] }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

function meAs(role: Role): Me {
  return { userId: 'user-1', trees: [{ treeId: TREE, name: 'Brightwater Family', role }] }
}

/** An API whose graph holds whoever the test saved. */
function treeApi(role: Role, overrides: Partial<Api> = {}) {
  let saved: Person | undefined
  const api = fakeApi({
    fetchMe: inTurn(meAs(role)),
    fetchGraph: () =>
      Promise.resolve(
        saved
          ? {
              treeVersion: 1,
              people: [{ id: saved.id, sex: saved.sex, name: 'Hazel Brightwater' }],
              families: [],
            }
          : EMPTY,
      ),
    saveChanges: (_token, _tree, changes: Change[]) => {
      const [change] = changes
      if (change?.action === 'create' && change.type === 'person') {
        saved = { ...change.record, version: 1 }
      }
      return Promise.resolve({
        treeVersion: 1,
        records: saved ? [{ type: 'person', id: saved.id, version: 1 }] : [],
      })
    },
    setMyPerson: (_token, _tree, personId) => Promise.resolve({ personId }),
    ...overrides,
  })
  return api
}

function renderAt(path: string, api: ReturnType<typeof treeApi>) {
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

const group = (name: string) => screen.findByRole('group', { name })
const textbox = async (groupName: string, label: string) =>
  within(await group(groupName)).getByRole<HTMLInputElement>('textbox', { name: label })
const type = async (groupName: string, label: string, value: string) => {
  fireEvent.change(await textbox(groupName, label), { target: { value } })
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

describe('an empty tree', () => {
  it('asks an owner to add the first person, or import instead', async () => {
    renderAt(`/trees/${TREE}`, treeApi('owner'))
    expect(await screen.findByText('This tree is empty.')).toBeDefined()
    expect(screen.getByRole('link', { name: 'Add the first person' }).getAttribute('href')).toBe(
      `/trees/${TREE}/people/new`,
    )
    expect(screen.getByRole('link', { name: 'Import a GEDCOM file' }).getAttribute('href')).toBe(
      `/trees/${TREE}/manage`,
    )
  })

  it('asks an editor to add the first person, without importing', async () => {
    renderAt(`/trees/${TREE}`, treeApi('editor'))
    expect(await screen.findByRole('link', { name: 'Add the first person' })).toBeDefined()
    expect(screen.queryByRole('link', { name: 'Import a GEDCOM file' })).toBeNull()
  })

  it('tells a viewer it is empty, and nothing more', async () => {
    renderAt(`/trees/${TREE}`, treeApi('viewer'))
    expect(await screen.findByText('This tree is empty.')).toBeDefined()
    expect(screen.queryByRole('link', { name: 'Add the first person' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Import a GEDCOM file' })).toBeNull()
  })
})

describe('the person form', () => {
  it('is for owners and editors only', async () => {
    renderAt(`/trees/${TREE}/people/new`, treeApi('viewer'))
    expect(
      await screen.findByText('Only editors and owners can add people to this tree.'),
    ).toBeDefined()
    expect(screen.queryByRole('group', { name: 'Name' })).toBeNull()
  })

  it('asks for a name, sex, and a birth and death with date and place', async () => {
    renderAt(`/trees/${TREE}/people/new`, treeApi('editor'))
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Add the first person' }),
    ).toBeDefined()
    expect(document.title).toBe('Add a person · Example Family Tree')
    for (const label of [
      'Given names',
      'Surname',
      'Title',
      'Nickname',
      'Surname prefix',
      'Suffix',
    ]) {
      expect(await textbox('Name', label)).toBeDefined()
    }
    const sex = await group('Sex')
    expect(within(sex).getAllByRole('radio')).toHaveLength(4)
    for (const label of ['Female', 'Male', 'Other', 'Not known']) {
      expect(within(sex).getByRole('radio', { name: label })).toBeDefined()
    }
    expect(within(sex).getByRole('radio', { name: 'Not known' })).toHaveProperty('checked', true)
    for (const event of ['Birth', 'Death']) {
      expect(await textbox(event, 'Date')).toBeDefined()
      expect(await textbox(event, 'Place')).toBeDefined()
    }
  })

  it('adds and removes other names, each with its kind', async () => {
    renderAt(`/trees/${TREE}/people/new`, treeApi('editor'))
    fireEvent.click(await screen.findByRole('button', { name: 'Add another name' }))
    const second = await group('Name 2')
    expect(within(second).getByRole('combobox', { name: 'Kind of name' })).toBeDefined()
    fireEvent.click(within(second).getByRole('button', { name: 'Remove name 2' }))
    expect(screen.queryByRole('group', { name: 'Name 2' })).toBeNull()
  })

  describe('reads a date back as you type it', () => {
    const readBackOf = async (event: string) => {
      const date = await textbox(event, 'Date')
      const ids = (date.getAttribute('aria-describedby') ?? '').split(' ')
      return ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ')
    }

    it('in words', async () => {
      renderAt(`/trees/${TREE}/people/new`, treeApi('editor'))
      await type('Birth', 'Date', 'abt 1850')
      expect(await readBackOf('Birth')).toContain('Reads as: about 1850')
      await type('Birth', 'Date', 'bet 1850 and 1855')
      expect(await readBackOf('Birth')).toContain('Reads as: between 1850 and 1855')
      await type('Death', 'Date', 'March 12, 1910')
      expect(await readBackOf('Death')).toContain('Reads as: 12 March 1910')
    })

    it("or says it will be kept as written, or that there's no such date", async () => {
      renderAt(`/trees/${TREE}/people/new`, treeApi('editor'))
      await type('Birth', 'Date', 'in the great frost')
      expect(await readBackOf('Birth')).toContain(
        "We can't read this as a date, so it will be kept as written.",
      )
      await type('Birth', 'Date', '31 Feb 1850')
      expect(await readBackOf('Birth')).toContain("There's no such date. Check the day and month.")
    })
  })

  describe("the date's hint, below its box (#174)", () => {
    const HINT = 'Such as 12 March 1850, about 1850 or between 1850 and 1855.'
    const follows = (first: Node, second: Node) =>
      (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0

    it('comes after the date box, and before how the date reads back', async () => {
      renderAt(`/trees/${TREE}/people/new`, treeApi('editor'))
      await type('Birth', 'Date', 'abt 1850')
      const birth = await group('Birth')
      const date = await textbox('Birth', 'Date')
      const hint = within(birth).getByText(HINT)
      const readBack = within(birth).getByText('Reads as: about 1850')
      expect(follows(date, hint)).toBe(true)
      expect(follows(hint, readBack)).toBe(true)
    })

    it('still describes the date box for screen readers, before the read-back', async () => {
      renderAt(`/trees/${TREE}/people/new`, treeApi('editor'))
      await type('Birth', 'Date', 'abt 1850')
      const date = await textbox('Birth', 'Date')
      const described = (date.getAttribute('aria-describedby') ?? '')
        .split(' ')
        .map((id) => document.getElementById(id)?.textContent)
      expect(described).toEqual([HINT, 'Reads as: about 1850'])
    })

    it.each(['Birth', 'Death'])(
      'leaves nothing between a label and its box in %s, so Date and Place start level',
      async (event) => {
        renderAt(`/trees/${TREE}/people/new`, treeApi('editor'))
        for (const label of ['Date', 'Place']) {
          const box = await textbox(event, label)
          const tag = document.querySelector(`label[for="${box.id}"]`)
          expect(tag?.nextElementSibling, label).toBe(box)
        }
      },
    )

    it('keeps an error above the date box, as every other field has it', async () => {
      renderAt(`/trees/${TREE}/people/new`, treeApi('editor'))
      await type('Birth', 'Date', '31 Feb 1850')
      fireEvent.click(await screen.findByRole('button', { name: 'Save' }))
      await screen.findByRole('alert')
      const date = await textbox('Birth', 'Date')
      const error = within(await group('Birth')).getByText(
        "There's no such date. Check the day and month.",
      )
      expect(follows(error, date)).toBe(true)
    })
  })

  it('shows errors next to their fields, and a summary that takes focus, without saving', async () => {
    const api = treeApi('editor')
    renderAt(`/trees/${TREE}/people/new`, api)
    await type('Birth', 'Date', '31 Feb 1850')
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }))

    const summary = await screen.findByRole('alert')
    await waitFor(() => {
      expect(document.activeElement).toBe(summary)
    })
    expect(summary.textContent).toContain('A name needs a given name, surname or nickname')
    expect(summary.textContent).toContain("There's no such date. Check the day and month.")

    const given = await textbox('Name', 'Given names')
    expect(given.getAttribute('aria-invalid')).toBe('true')
    const describedBy = (given.getAttribute('aria-describedby') ?? '').split(' ')
    expect(describedBy.map((id) => document.getElementById(id)?.textContent)).toContain(
      'A name needs a given name, surname or nickname',
    )
    expect((await textbox('Birth', 'Date')).getAttribute('aria-invalid')).toBe('true')
    expect(
      within(summary)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual([`#${given.id}`, `#${(await textbox('Birth', 'Date')).id}`])
    expect(api.saveChanges).not.toHaveBeenCalled()
  })

  it("drops a field's error once it is changed, from the field and the summary", async () => {
    renderAt(`/trees/${TREE}/people/new`, treeApi('editor'))
    await type('Birth', 'Date', '31 Feb 1850')
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }))
    const summary = await screen.findByRole('alert')
    await type('Birth', 'Date', 'c. 1850')
    expect(summary.textContent).not.toContain("There's no such date.")
    expect(summary.textContent).toContain('A name needs a given name, surname or nickname')
    expect((await textbox('Birth', 'Date')).getAttribute('aria-invalid')).toBeNull()
    await type('Name', 'Given names', 'Hazel')
    expect(screen.queryByRole('alert')).toBeNull()
    expect((await textbox('Name', 'Given names')).getAttribute('aria-invalid')).toBeNull()
  })

  it('creates the person, refreshes the tree and opens it on them, offering "This is me"', async () => {
    const api = treeApi('editor')
    const { history } = renderAt(`/trees/${TREE}/people/new`, api)
    await type('Name', 'Given names', 'Hazel')
    await type('Name', 'Surname', 'Brightwater')
    fireEvent.click(within(await group('Sex')).getByRole('radio', { name: 'Female' }))
    await type('Birth', 'Date', 'abt 1850')
    await type('Birth', 'Place', 'Little Fenwick')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(api.saveChanges).toHaveBeenCalledTimes(1)
    })
    const [token, tree, changes] = api.saveChanges.mock.calls[0] ?? []
    expect([token, tree]).toEqual([TOKEN, TREE])
    const [change] = changes ?? []
    expect(change).toEqual({
      action: 'create',
      type: 'person',
      record: {
        id: expect.stringMatching(UUID) as unknown,
        sex: 'female',
        names: [{ given: 'Hazel', surname: 'Brightwater' }],
        events: [
          {
            type: 'birth',
            date: parseTypedDate('abt 1850').date,
            place: { name: 'Little Fenwick' },
          },
        ],
      },
    })
    const newId = change?.action === 'create' ? change.record.id : ''

    expect(
      await screen.findByRole('group', { name: 'Family tree centered on Hazel Brightwater' }),
    ).toBeDefined()
    expect(history.location.pathname).toBe(`/trees/${TREE}`)
    expect(new URLSearchParams(history.location.search).get('person')).toBe(newId)

    expect(screen.getByText('Hazel Brightwater is in the tree.')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'This is me' }))
    await waitFor(() => {
      expect(api.setMyPerson).toHaveBeenCalledWith(TOKEN, TREE, newId)
    })
    expect(await screen.findByText('This is you.')).toBeDefined()
  })

  it('explains when the tree is busy, and keeps what was typed', async () => {
    const api = treeApi('editor', {
      saveChanges: () => Promise.reject(new ApiError(409, 'busy', 'import_in_progress')),
    })
    renderAt(`/trees/${TREE}/people/new`, api)
    await type('Name', 'Given names', 'Hazel')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The tree is busy with an import. Try again when it has finished.',
    )
    expect((await textbox('Name', 'Given names')).value).toBe('Hazel')
  })

  it('goes back to the tree without saving', async () => {
    const api = treeApi('editor')
    const { history } = renderAt(`/trees/${TREE}/people/new`, api)
    fireEvent.click(await screen.findByRole('link', { name: 'Cancel' }))
    await waitFor(() => {
      expect(history.location.pathname).toBe(`/trees/${TREE}`)
    })
    expect(api.saveChanges).not.toHaveBeenCalled()
  })
})
