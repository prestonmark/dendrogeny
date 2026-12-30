import type { Me, TreeGraph } from '@dendrogeny/domain'
import { createMemoryHistory } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { App } from '../App.tsx'
import type { AuthClient } from '../auth/auth-client.ts'
import { createQueryClient } from '../query-client.ts'
import { fakeApi, inTurn } from '../testing/fake-api.ts'

// Search in the header (#87): the ARIA combobox pattern, in the whole app. Made-up people.

const TREE = 'tree-a'
const id = (n: number) => `99999999-9999-4999-8999-${String(n).padStart(12, '0')}`
const HAZEL = id(1)
const OAK = id(2)
const ELM = id(3)
const BIRCH = id(4)
const ROWAN = id(5)

const GRAPH: TreeGraph = {
  treeVersion: 2,
  people: [
    {
      id: HAZEL,
      sex: 'female',
      name: 'Hazel Brightwater',
      otherNames: ['Hazel Quince'],
      birth: { type: 'birth', date: 'March 1850', year: 1850 },
      death: { type: 'death', date: 'about 1910', year: 1910, qualifier: 'about' },
    },
    {
      id: OAK,
      sex: 'male',
      name: 'Oak Brightwater',
      birth: { type: 'birth', date: '1820', year: 1820 },
    },
    { id: ELM, sex: 'female', name: 'Elm Brightwater' },
    { id: BIRCH, sex: 'male', name: 'Birch Brightwater' },
    { id: ROWAN, sex: 'male', name: 'Rowan Quince' },
  ],
  families: [
    { id: id(101), partners: [OAK, ELM], children: [{ personId: HAZEL }, { personId: BIRCH }] },
    { id: id(102), partners: [HAZEL, ROWAN], children: [] },
  ],
}

const ME: Me = {
  userId: 'user-1',
  trees: [{ treeId: TREE, name: 'Brightwater Family', role: 'viewer' }],
}

function renderSearch() {
  const history = createMemoryHistory({ initialEntries: [`/trees/${TREE}/relationship`] })
  const auth: AuthClient = {
    getUser: () => Promise.resolve({ email: undefined, accessToken: 'access-token-1' }),
    signIn: () => Promise.resolve(),
    completeSignIn: () => Promise.reject(new Error('unused')),
    signOut: () => Promise.resolve(),
    addPasskeyUrl: () => 'https://auth.example.com/passkeys/add',
  }
  // Person pages ask for details this test doesn't give; their headings come from the graph.
  const api = fakeApi({ fetchMe: inTurn(ME), fetchGraph: inTurn(GRAPH) })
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

const searchBox = () => screen.findByRole('combobox', { name: 'Search people' })

async function type(text: string) {
  const box = await searchBox()
  box.focus()
  fireEvent.change(box, { target: { value: text } })
  return box
}

const options = () => within(screen.getByRole('listbox')).getAllByRole('option')
const optionNames = () => options().map((option) => option.querySelector('strong')?.textContent)
const status = () => within(screen.getByRole('search')).getByRole('status')

afterEach(cleanup)

describe('search', () => {
  it('sits in the header of tree pages, closed until you type', async () => {
    renderSearch()
    const box = await searchBox()
    expect(within(screen.getByRole('banner')).getByRole('search')).toBeDefined()
    expect(box.getAttribute('aria-expanded')).toBe('false')
    expect(box.getAttribute('aria-autocomplete')).toBe('list')
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('lists matches as you type, best first, with life years and a parent or partner', async () => {
    renderSearch()
    const box = await type('bright')
    expect(box.getAttribute('aria-expanded')).toBe('true')
    expect(box.getAttribute('aria-controls')).toBe(screen.getByRole('listbox').id)
    expect(optionNames()).toEqual([
      'Oak Brightwater',
      'Hazel Brightwater',
      'Birch Brightwater',
      'Elm Brightwater',
    ])
    const hazel = options()[1]
    expect(hazel?.textContent).toContain('March 1850 – about 1910')
    expect(hazel?.textContent).toContain('Child of Oak Brightwater and Elm Brightwater')
    expect(options()[0]?.textContent).toContain('Partner of Elm Brightwater')
    expect(status().textContent).toBe('4 people found')
  })

  it('finds people by other names, and says so for one', async () => {
    renderSearch()
    await type('quince')
    expect(optionNames()).toEqual(['Hazel Brightwater', 'Rowan Quince'])
    expect(options()[1]?.textContent).toContain('Partner of Hazel Brightwater')
    await type('rowan')
    expect(status().textContent).toBe('1 person found')
  })

  it('narrows the matches with a year', async () => {
    renderSearch()
    await type('brightwater 1820')
    expect(optionNames()).toEqual(['Oak Brightwater'])
  })

  it('says when no one matches', async () => {
    renderSearch()
    const box = await type('zzz')
    expect(status().textContent).toBe('No one found')
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(box.getAttribute('aria-expanded')).toBe('false')
  })

  describe('with a keyboard', () => {
    it('highlights the first match, and moves through them with the arrow keys', async () => {
      renderSearch()
      const box = await type('bright')
      const active = () => box.getAttribute('aria-activedescendant')
      expect(active()).toBe(options()[0]?.id)
      expect(options()[0]?.getAttribute('aria-selected')).toBe('true')
      fireEvent.keyDown(box, { key: 'ArrowDown' })
      expect(active()).toBe(options()[1]?.id)
      expect(options()[0]?.getAttribute('aria-selected')).toBe('false')
      expect(options()[1]?.getAttribute('aria-selected')).toBe('true')
      fireEvent.keyDown(box, { key: 'ArrowUp' })
      fireEvent.keyDown(box, { key: 'ArrowUp' })
      expect(active()).toBe(options()[3]?.id)
      fireEvent.keyDown(box, { key: 'ArrowDown' })
      expect(active()).toBe(options()[0]?.id)
    })

    it('opens the highlighted person with Enter, and empties the box', async () => {
      const { history } = renderSearch()
      const box = await type('bright')
      fireEvent.keyDown(box, { key: 'ArrowDown' })
      fireEvent.keyDown(box, { key: 'Enter' })
      expect(
        await screen.findByRole('heading', { level: 1, name: 'Hazel Brightwater' }),
      ).toBeDefined()
      expect(history.location.pathname).toBe(`/trees/${TREE}/people/${HAZEL}`)
      expect((box as HTMLInputElement).value).toBe('')
      expect(box.getAttribute('aria-expanded')).toBe('false')
    })

    it('closes the list with Escape, then empties the box', async () => {
      renderSearch()
      const box = await type('bright')
      fireEvent.keyDown(box, { key: 'Escape' })
      expect(box.getAttribute('aria-expanded')).toBe('false')
      expect(screen.queryByRole('listbox')).toBeNull()
      expect((box as HTMLInputElement).value).toBe('bright')
      fireEvent.keyDown(box, { key: 'Escape' })
      expect((box as HTMLInputElement).value).toBe('')
    })

    it('opens the list again with the down arrow', async () => {
      renderSearch()
      const box = await type('bright')
      fireEvent.keyDown(box, { key: 'Escape' })
      fireEvent.keyDown(box, { key: 'ArrowDown' })
      expect(box.getAttribute('aria-expanded')).toBe('true')
    })
  })

  it('opens a person when you tap their match', async () => {
    renderSearch()
    await type('rowan')
    fireEvent.click(options()[0] as HTMLElement)
    expect(await screen.findByRole('heading', { level: 1, name: 'Rowan Quince' })).toBeDefined()
  })

  it('closes when focus leaves it', async () => {
    renderSearch()
    const box = await type('bright')
    screen.getByRole('button', { name: 'Tree' }).focus()
    await waitFor(() => {
      expect(box.getAttribute('aria-expanded')).toBe('false')
    })
  })

  it('has a button to close it, for when it fills a phone screen', async () => {
    renderSearch()
    const box = await type('bright')
    fireEvent.click(screen.getByRole('button', { name: 'Close search' }))
    expect(box.getAttribute('aria-expanded')).toBe('false')
    expect((box as HTMLInputElement).value).toBe('')
  })
})
