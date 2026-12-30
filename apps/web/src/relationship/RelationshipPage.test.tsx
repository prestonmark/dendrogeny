import type { Me, TreeGraph, TreeSummary } from '@dendrogeny/domain'
import { createMemoryHistory } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { App } from '../App.tsx'
import type { AuthClient } from '../auth/auth-client.ts'
import { createQueryClient } from '../query-client.ts'
import { fakeApi, inTurn } from '../testing/fake-api.ts'

// The relationship finder (#88), in the whole app. Made-up people.

const TREE = 'tree-a'
const id = (n: number) => `12121212-1212-4121-8121-${String(n).padStart(12, '0')}`
const BRIAR = id(1)
const OAK = id(2)
const ASH = id(3)
const HAZEL = id(4)
const MOSS = id(5)
const ROWAN = id(6)
const WILLOW = id(7)
const LARCH = id(8)
const STRANGER = id(9)
const ROWAN_PARENT = id(10)

/**
 * Briar's sons Oak and Ash; Oak's daughter Hazel and Ash's son Moss are first cousins. Hazel
 * and Rowan have a daughter, Willow; Rowan's brother Larch is Moss's relative by marriage.
 * Stranger has no family recorded.
 */
const GRAPH: TreeGraph = {
  treeVersion: 5,
  people: [
    { id: BRIAR, sex: 'female', name: 'Briar Brightwater' },
    { id: OAK, sex: 'male', name: 'Oak Brightwater' },
    { id: ASH, sex: 'male', name: 'Ash Brightwater' },
    {
      id: HAZEL,
      sex: 'female',
      name: 'Hazel Brightwater',
      birth: { type: 'birth', date: 'March 1850', year: 1850 },
    },
    { id: MOSS, sex: 'male', name: 'Moss Brightwater' },
    { id: ROWAN, sex: 'male', name: 'Rowan Quince' },
    { id: WILLOW, sex: 'female', name: 'Willow Quince' },
    { id: LARCH, sex: 'male', name: 'Larch Quince' },
    { id: STRANGER, sex: 'female', name: 'Sorrel Dunmore' },
    { id: ROWAN_PARENT, sex: 'unknown', name: 'Teasel Quince' },
  ],
  families: [
    { id: id(101), partners: [BRIAR], children: [{ personId: OAK }, { personId: ASH }] },
    { id: id(102), partners: [OAK], children: [{ personId: HAZEL }] },
    { id: id(103), partners: [ASH], children: [{ personId: MOSS }] },
    { id: id(104), partners: [HAZEL, ROWAN], children: [{ personId: WILLOW }] },
    {
      id: id(105),
      partners: [ROWAN_PARENT],
      children: [{ personId: ROWAN }, { personId: LARCH }],
    },
  ],
}

function meWith(links: Partial<Pick<TreeSummary, 'personId' | 'homePersonId'>> = {}): Me {
  return {
    userId: 'user-1',
    trees: [{ treeId: TREE, name: 'Brightwater Family', role: 'viewer', ...links }],
  }
}

function renderFinder(search: string, me: Me = meWith(), graph: TreeGraph = GRAPH) {
  const history = createMemoryHistory({
    initialEntries: [`/trees/${TREE}/relationship${search}`],
  })
  const auth: AuthClient = {
    getUser: () => Promise.resolve({ email: undefined, accessToken: 'access-token-1' }),
    signIn: () => Promise.resolve(),
    completeSignIn: () => Promise.reject(new Error('unused')),
    signOut: () => Promise.resolve(),
    addPasskeyUrl: () => 'https://auth.example.com/passkeys/add',
  }
  const api = fakeApi({ fetchMe: inTurn(me), fetchGraph: inTurn(graph) })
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

const field = (label: 'First person' | 'Second person') =>
  screen.findByRole('combobox', { name: label })
const valueOf = async (label: 'First person' | 'Second person') =>
  ((await field(label)) as HTMLInputElement).value
const results = () => screen.findByRole('region', { name: 'How they are related' })
const sentences = async () =>
  within(await results())
    .getAllByRole('listitem')
    .filter((item) => item.parentElement?.getAttribute('aria-label') === 'Relationships')
    .map((item) => item.querySelector('p')?.textContent)
const searchOf = (history: ReturnType<typeof createMemoryHistory>) =>
  new URLSearchParams(history.location.search)

afterEach(cleanup)

describe('the relationship finder', () => {
  describe('the first person', () => {
    it('is you, when you have said who you are, and goes in the address', async () => {
      const { history } = renderFinder(`?b=${MOSS}`, meWith({ personId: HAZEL, homePersonId: OAK }))
      expect(await valueOf('First person')).toBe('Hazel Brightwater')
      expect(await valueOf('Second person')).toBe('Moss Brightwater')
      expect(await sentences()).toEqual(["Moss Brightwater is Hazel Brightwater's first cousin."])
      await waitFor(() => {
        expect(searchOf(history).get('a')).toBe(HAZEL)
      })
      expect(searchOf(history).get('b')).toBe(MOSS)
    })

    it('is the home person, when you have not', async () => {
      renderFinder(`?b=${MOSS}`, meWith({ homePersonId: OAK }))
      expect(await valueOf('First person')).toBe('Oak Brightwater')
      expect(await sentences()).toEqual(["Moss Brightwater is Oak Brightwater's nephew."])
    })

    it('is whoever the address names, when it names someone', async () => {
      renderFinder(`?a=${WILLOW}&b=${HAZEL}`, meWith({ personId: MOSS }))
      expect(await valueOf('First person')).toBe('Willow Quince')
      expect(await sentences()).toEqual(["Hazel Brightwater is Willow Quince's mother."])
    })
  })

  it('asks for two people when it has fewer', async () => {
    renderFinder('')
    expect(await screen.findByText("Choose two people to see how they're related.")).toBeDefined()
    expect(await valueOf('First person')).toBe('')
    expect(screen.queryByRole('region', { name: 'How they are related' })).toBeNull()
  })

  it('chooses someone with the search box', async () => {
    const { history } = renderFinder(`?a=${HAZEL}`)
    const second = await field('Second person')
    second.focus()
    fireEvent.change(second, { target: { value: 'wil' } })
    expect(within(screen.getByRole('listbox')).getAllByRole('option')).toHaveLength(1)
    fireEvent.keyDown(second, { key: 'Enter' })
    await waitFor(() => {
      expect(searchOf(history).get('b')).toBe(WILLOW)
    })
    expect((second as HTMLInputElement).value).toBe('Willow Quince')
    expect(await sentences()).toEqual(["Willow Quince is Hazel Brightwater's daughter."])
  })

  it('puts the chosen name back when you leave the box without choosing', async () => {
    renderFinder(`?a=${HAZEL}&b=${MOSS}`)
    const second = await field('Second person')
    second.focus()
    fireEvent.change(second, { target: { value: 'wil' } })
    screen.getByRole('button', { name: 'Swap' }).focus()
    await waitFor(() => {
      expect((second as HTMLInputElement).value).toBe('Moss Brightwater')
    })
  })

  it('swaps the two people', async () => {
    const { history } = renderFinder(`?a=${HAZEL}&b=${WILLOW}`)
    await results()
    fireEvent.click(screen.getByRole('button', { name: 'Swap' }))
    await waitFor(() => {
      expect(searchOf(history).get('a')).toBe(WILLOW)
    })
    expect(searchOf(history).get('b')).toBe(HAZEL)
    expect(await valueOf('First person')).toBe('Willow Quince')
    expect(await valueOf('Second person')).toBe('Hazel Brightwater')
    expect(await sentences()).toEqual(["Hazel Brightwater is Willow Quince's mother."])
  })

  it('shows the path as a chain of links to each person', async () => {
    renderFinder(`?a=${HAZEL}&b=${MOSS}`)
    const path = within(await results()).getByRole('list', { name: 'Path' })
    const links = within(path).getAllByRole('link')
    expect(links.map((link) => link.textContent)).toEqual([
      'Hazel Brightwater',
      'Oak Brightwater',
      'Briar Brightwater',
      'Ash Brightwater',
      'Moss Brightwater',
    ])
    expect(links[1]?.getAttribute('href')).toBe(`/trees/${TREE}/people/${OAK}`)
  })

  it('lists every way two people are related, closest first', async () => {
    // Ivy and Ash are first cousins who married; their daughter Wren is both.
    const GRAN = id(21)
    const MUM = id(22)
    const DAD = id(23)
    const IVY = id(24)
    const COUSIN = id(25)
    const WREN = id(26)
    const cousins: TreeGraph = {
      treeVersion: 1,
      people: [
        { id: GRAN, sex: 'female', name: 'Gran Fernsby' },
        { id: MUM, sex: 'female', name: 'Mum Fernsby' },
        { id: DAD, sex: 'male', name: 'Dad Fernsby' },
        { id: IVY, sex: 'female', name: 'Ivy Fernsby' },
        { id: COUSIN, sex: 'male', name: 'Ash Fernsby' },
        { id: WREN, sex: 'female', name: 'Wren Fernsby' },
      ],
      families: [
        { id: id(201), partners: [GRAN], children: [{ personId: MUM }, { personId: DAD }] },
        { id: id(202), partners: [MUM], children: [{ personId: IVY }] },
        { id: id(203), partners: [DAD], children: [{ personId: COUSIN }] },
        { id: id(204), partners: [IVY, COUSIN], children: [{ personId: WREN }] },
      ],
    }
    renderFinder(`?a=${IVY}&b=${WREN}`, meWith(), cousins)
    expect(await sentences()).toEqual([
      "Wren Fernsby is Ivy Fernsby's daughter.",
      "Wren Fernsby is Ivy Fernsby's first cousin once removed.",
    ])
  })

  it('says when two people are related only by marriage, with the path', async () => {
    renderFinder(`?a=${MOSS}&b=${LARCH}`)
    expect(await sentences()).toEqual(['Larch Quince is related to Moss Brightwater by marriage.'])
    expect(within(await results()).getByRole('list', { name: 'Path' })).toBeDefined()
  })

  it('says when two people are not related', async () => {
    renderFinder(`?a=${HAZEL}&b=${STRANGER}`)
    expect(
      await screen.findByText(
        "Hazel Brightwater and Sorrel Dunmore aren't related, as far as this tree shows.",
      ),
    ).toBeDefined()
    expect(screen.queryByRole('list', { name: 'Path' })).toBeNull()
  })

  it('says when the same person is chosen twice', async () => {
    renderFinder(`?a=${HAZEL}&b=${HAZEL}`)
    expect(await screen.findByText("You've chosen the same person twice.")).toBeDefined()
  })
})
