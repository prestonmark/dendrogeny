import {
  MATCH_WEIGHTS,
  type DuplicatesResponse,
  type Me,
  type PersonMatch,
  type Role,
} from '@dendrogeny/domain'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type Api } from '../api.ts'
import {
  CHILD,
  EMPTY_GRAPH,
  fakeApi,
  GRAPH,
  PARENT_A,
  PARENT_B,
  TREE,
  UNNAMED,
} from '../testing/fake-api.ts'
import { renderApp, stubBrowser } from '../testing/render-app.tsx'
import { reasonWords } from './reasons.ts'

// The Possible duplicates page (#201), in the whole app. Made-up people.

const pair = (a: string, b: string, rest: Partial<PersonMatch> = {}): PersonMatch => ({
  a,
  b,
  score: 80,
  band: 'likely',
  reasons: ['same_name', 'same_birth_date'],
  ...rest,
})

const answer = (pairs: PersonMatch[], total = pairs.length): DuplicatesResponse => ({
  treeVersion: 7,
  pairs,
  total,
})

const LIKELY = pair(PARENT_A, PARENT_B)
const POSSIBLE = pair(PARENT_A, CHILD, {
  score: 55,
  band: 'possible',
  reasons: ['similar_surname', 'nickname', 'different_father'],
})

const me = (role: Role): Me => ({
  userId: 'user-1',
  trees: [{ treeId: TREE, name: 'Larkspur Family', role }],
})

function pageApi(
  response: DuplicatesResponse,
  overrides: Partial<Api> = {},
  role: Role = 'editor',
) {
  return fakeApi({
    fetchMe: () => Promise.resolve(me(role)),
    fetchGraph: () => Promise.resolve(GRAPH),
    fetchDuplicates: () => Promise.resolve(response),
    markDistinct: () => Promise.resolve(),
    ...overrides,
  })
}

const PATH = `/trees/${TREE}/duplicates`
const items = async () =>
  within(await screen.findByRole('list', { name: 'Possible duplicates' }))
    .getAllByRole('listitem')
    .filter((item) => item.hasAttribute('data-pair'))

beforeEach(stubBrowser)
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('the Possible duplicates page', () => {
  it('lists each pair with how sure it is and why, most likely first', async () => {
    renderApp(PATH, pageApi(answer([LIKELY, POSSIBLE])))
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Possible duplicates' }),
    ).toBeTruthy()
    const [likely, possible] = await items()
    expect(likely?.textContent).toContain('Probably the same person')
    expect(likely?.textContent).toContain('Alike: same name, same birth date')
    expect(likely?.textContent).not.toContain('Unlike')
    expect(possible?.textContent).toContain('Possibly the same person')
    expect(possible?.textContent).toContain('Alike: similar surname, nickname')
    expect(possible?.textContent).toContain('Unlike: different father')
  })

  it('links each person, with their life years and family to tell them apart', async () => {
    renderApp(PATH, pageApi(answer([POSSIBLE])))
    const [item] = await items()
    const links = within(item as HTMLElement).getAllByRole('link')
    expect(links[0]?.getAttribute('href')).toBe(`/trees/${TREE}/people/${PARENT_A}`)
    expect(links[1]?.getAttribute('href')).toBe(`/trees/${TREE}/people/${CHILD}`)
    expect(item?.textContent).toContain('Partner of Rowan Larkspur')
    expect(item?.textContent).toContain('Child of Ivy Larkspur and Rowan Larkspur')
  })

  it('opens the merge page with the two', async () => {
    renderApp(PATH, pageApi(answer([LIKELY])))
    const link = await screen.findByRole('link', { name: 'Merge Ivy Larkspur and Rowan Larkspur' })
    expect(link.getAttribute('href')).toBe(
      `/trees/${TREE}/people/${PARENT_A}/merge?with=${PARENT_B}`,
    )
  })

  it('marks a pair as not the same person, takes it off the list and says so', async () => {
    const api = pageApi(answer([LIKELY, POSSIBLE]))
    renderApp(PATH, api)
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Not the same person: Ivy Larkspur and Rowan Larkspur',
      }),
    )
    expect(
      await screen.findByText("Ivy Larkspur and Rowan Larkspur won't be suggested again."),
    ).toBeTruthy()
    expect(api.markDistinct).toHaveBeenCalledWith('access-token-1', TREE, [PARENT_A, PARENT_B])
    expect(await items()).toHaveLength(1)
    // The button has gone, so focus goes to the message.
    expect(document.activeElement?.textContent).toContain("won't be suggested again")
  })

  it('keeps the pair, and says why, when marking fails', async () => {
    renderApp(
      PATH,
      pageApi(answer([LIKELY]), {
        markDistinct: () => Promise.reject(new ApiError(409, 'x', 'import_in_progress')),
      }),
    )
    fireEvent.click(await screen.findByRole('button', { name: /^Not the same person/ }))
    expect((await screen.findByRole('alert')).textContent).toContain(
      'The tree is busy with an import.',
    )
    expect(await items()).toHaveLength(1)
  })

  it('says when there are none', async () => {
    renderApp(PATH, pageApi(answer([])))
    expect(await screen.findByText(/^No one in this tree looks like/)).toBeTruthy()
  })

  it('says when there are none left', async () => {
    renderApp(PATH, pageApi(answer([LIKELY])))
    fireEvent.click(await screen.findByRole('button', { name: /^Not the same person/ }))
    expect(await screen.findByText(/^No one in this tree looks like/)).toBeTruthy()
  })

  it('shows twenty at a time, and says how many there are', async () => {
    const many = Array.from({ length: 45 }, () => LIKELY)
    renderApp(PATH, pageApi(answer(many, 780)))
    expect(await items()).toHaveLength(20)
    expect(screen.getByText('780 pairs. Only the 45 most likely are listed.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
    expect(await items()).toHaveLength(40)
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
    expect(await items()).toHaveLength(45)
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull()
  })

  it('leaves out a pair whose person has just gone from the tree', async () => {
    renderApp(PATH, pageApi(answer([LIKELY, pair(PARENT_A, UNNAMED.replace(/4$/, '9'))])))
    expect(await items()).toHaveLength(1)
  })

  it("says when it couldn't check, and tries again", async () => {
    const fetchDuplicates = vi
      .fn<Api['fetchDuplicates']>()
      .mockRejectedValueOnce(new ApiError(500, 'x'))
      .mockResolvedValue(answer([LIKELY]))
    renderApp(PATH, pageApi(answer([]), { fetchDuplicates }))
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(await items()).toHaveLength(1)
  })

  it('is for editors and owners, and asks the API nothing for anyone else', async () => {
    const api = pageApi(answer([LIKELY]), {}, 'viewer')
    renderApp(PATH, api)
    expect(await screen.findByText('Only editors and owners can merge people.')).toBeTruthy()
    expect(api.fetchDuplicates).not.toHaveBeenCalled()
  })

  it('has nothing to check in an empty tree', async () => {
    renderApp(PATH, pageApi(answer([]), { fetchGraph: () => Promise.resolve(EMPTY_GRAPH) }))
    await waitFor(() => {
      expect(screen.getByText(/^No one in this tree looks like/)).toBeTruthy()
    })
  })
})

describe('reasonWords', () => {
  it('has words of its own for every reason, for and against', () => {
    const reasons = Object.keys(MATCH_WEIGHTS) as (keyof typeof MATCH_WEIGHTS)[]
    const words = reasons.map((reason) => reasonWords([reason]))
    expect(words.every(({ alike, unlike }) => alike.length + unlike.length === 1)).toBe(true)
    expect(new Set(words.flatMap(({ alike, unlike }) => [...alike, ...unlike])).size).toBe(
      reasons.length,
    )
    expect(reasonWords(['same_name', 'different_father', 'close_birth_date'])).toEqual({
      alike: ['same name', 'birth dates close together'],
      unlike: ['different father'],
    })
  })
})
