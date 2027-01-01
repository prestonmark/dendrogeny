import {
  parseDate,
  type FileLinksResponse,
  type MediaSummary,
  type Person,
  type Role,
  type TreeGraph,
} from '@dendrogeny/domain'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type Api } from '../api.ts'
import { CHILD, fakeApi, GRAPH, PARENT_A, PARENT_B, TREE } from '../testing/fake-api.ts'
import { renderApp, stubBrowser } from '../testing/render-app.tsx'

// Photos and documents on the person page (#238), in the whole app. Made-up people and files.

const id = (n: number) => `55555555-5555-4555-8555-${String(n).padStart(12, '0')}`
const [MILL, FAIR, LETTER, ELSEWHERE] = [id(1), id(2), id(3), id(4)]
const fileOf = (mediaId: string) => mediaId.replace(/^5+/, '66666666')

const MEDIA: MediaSummary[] = [
  // The list's order isn't the person's.
  { id: ELSEWHERE, fileId: fileOf(ELSEWHERE), format: 'jpeg', size: 9, width: 3, height: 2 },
  {
    id: LETTER,
    fileId: fileOf(LETTER),
    format: 'pdf',
    size: 2_400_000,
    title: 'Letter from the mill',
    date: parseDate('1899').date,
    people: [PARENT_A],
  },
  {
    id: FAIR,
    fileId: fileOf(FAIR),
    format: 'png',
    size: 9,
    width: 300,
    height: 200,
    people: [PARENT_A],
  },
  {
    id: MILL,
    fileId: fileOf(MILL),
    format: 'jpeg',
    size: 9,
    width: 300,
    height: 200,
    title: 'Outside the mill',
    date: parseDate('ABT 1890').date,
    people: [PARENT_A, PARENT_B],
  },
]

const ivy = (media?: string[]): Person => ({
  id: PARENT_A,
  sex: 'female',
  names: [{ type: 'birth', given: 'Ivy', surname: 'Larkspur' }],
  ...(media && { media }),
  version: 1,
})

let answers = 0
/** Links numbered by the request that gave them, so that a fresh one can be told apart. */
const giveLinks: Api['fetchFileLinks'] = (_token, _tree, files) => {
  answers += 1
  const time = String(answers)
  return Promise.resolve<FileLinksResponse>({
    links: files.map(({ fileId, version }) => ({
      fileId,
      version,
      url: `https://media.example.com/${fileId}/${version}?${time}`,
    })),
    expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
  })
}

function photosApi(role: Role = 'viewer', overrides: Partial<Api> = {}) {
  return fakeApi({
    fetchMe: () =>
      Promise.resolve({
        userId: 'user-1',
        trees: [{ treeId: TREE, name: 'Larkspur Family', role }],
      }),
    fetchGraph: () => Promise.resolve<TreeGraph>(GRAPH),
    fetchPerson: () => Promise.resolve(ivy([MILL, FAIR, LETTER])),
    fetchFamily: (_token, _tree, familyId) =>
      Promise.resolve({ id: familyId, partners: [PARENT_A, PARENT_B], children: [], version: 1 }),
    fetchMedia: () => Promise.resolve({ treeVersion: GRAPH.treeVersion, media: MEDIA }),
    fetchFileLinks: giveLinks,
    ...overrides,
  })
}

const PAGE = `/trees/${TREE}/people/${PARENT_A}`
const TITLE = 'Photos and documents'
const section = () => screen.findByRole('region', { name: TITLE })
const pictures = async () => within(await section()).findAllByRole<HTMLImageElement>('img')

/** What the page is waiting to see come near the screen. */
let watched: { element: Element; show: () => void }[] = []

/** Scrolls the photos that are waiting into view. */
async function scrollTo(index?: number) {
  await waitFor(() => {
    expect(watched.length).toBeGreaterThan(0)
  })
  await act(async () => {
    for (const { show } of index === undefined ? [...watched] : watched.slice(index, index + 1)) {
      show()
    }
    await Promise.resolve()
  })
}

beforeEach(() => {
  stubBrowser()
  watched = []
  answers = 0
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      callback: (entries: { isIntersecting: boolean; target: Element }[], self: unknown) => void
      constructor(callback: typeof this.callback) {
        this.callback = callback
      }
      observe(element: Element) {
        const show = () => {
          this.callback([{ isIntersecting: true, target: element }], this)
        }
        watched.push({ element, show })
      }
      unobserve(element: Element) {
        watched = watched.filter((each) => each.element !== element)
      }
      disconnect = vi.fn()
    },
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('photos on the person page', () => {
  it('come after the names, in the order the person has them', async () => {
    renderApp(PAGE, photosApi())
    expect((await pictures()).map((picture) => picture.alt)).toEqual([
      'Photo of Ivy Larkspur and Rowan Larkspur',
      'Photo of Ivy Larkspur',
    ])
    const titles = screen.getAllByRole('region').map((region) => {
      const label = region.getAttribute('aria-labelledby') ?? ''
      return document.getElementById(label)?.textContent
    })
    expect(titles.slice(0, 3)).toEqual(['Names', TITLE, 'Life events'])
  })

  it('say their title and date', async () => {
    renderApp(PAGE, photosApi())
    const photos = await within(await section()).findByRole('list', { name: 'Photos' })
    const [mill, fair] = within(photos).getAllByRole('listitem')
    expect(mill?.textContent).toContain('Outside the mill')
    expect(mill?.textContent).toContain('about 1890')
    expect(fair?.textContent).toBe('')
  })

  it('load only when they come near the screen, small, with their links asked for together', async () => {
    const api = photosApi()
    renderApp(PAGE, api)
    expect((await pictures()).map((picture) => picture.getAttribute('src'))).toEqual([null, null])
    expect(api.fetchFileLinks).not.toHaveBeenCalled()
    await scrollTo()
    await waitFor(async () => {
      expect((await pictures()).map((picture) => picture.getAttribute('src'))).toEqual([
        `https://media.example.com/${fileOf(MILL)}/small?1`,
        `https://media.example.com/${fileOf(FAIR)}/small?1`,
      ])
    })
    expect(api.fetchFileLinks).toHaveBeenCalledTimes(1)
  })

  it('get one fresh link when a picture fails to load, then say it could not be shown', async () => {
    const api = photosApi('viewer', { fetchPerson: () => Promise.resolve(ivy([MILL])) })
    renderApp(PAGE, api)
    await scrollTo()
    const source = async () => (await pictures())[0]?.getAttribute('src')
    await waitFor(async () => {
      expect(await source()).toMatch(/\?1$/)
    })
    fireEvent.error((await pictures())[0] as HTMLElement)
    await waitFor(async () => {
      expect(await source()).toMatch(/\?2$/)
    })
    fireEvent.error((await pictures())[0] as HTMLElement)
    expect(await within(await section()).findByText("This photo couldn't be shown.")).toBeDefined()
    expect(api.fetchFileLinks).toHaveBeenCalledTimes(2)
  })

  it('open their own page, which goes on to the next of this person', async () => {
    renderApp(PAGE, photosApi())
    const link = await within(await section()).findByRole('link', { name: /Outside the mill/ })
    expect(within(link).getByRole('img')).toBeDefined()
    expect(link.getAttribute('href')).toBe(`/trees/${TREE}/media/${MILL}?person=${PARENT_A}`)
  })

  it("aren't asked for when the person has none", async () => {
    const api = photosApi('viewer', { fetchPerson: () => Promise.resolve(ivy()) })
    renderApp(PAGE, api)
    await screen.findByRole('region', { name: 'Life events' })
    expect(screen.queryByRole('region', { name: TITLE })).toBeNull()
    expect(api.fetchMedia).not.toHaveBeenCalled()
  })

  it('can be tried again when the list fails to load, and the rest of the page shows', async () => {
    const api = photosApi()
    api.fetchMedia.mockRejectedValueOnce(new ApiError(500, 'failed'))
    renderApp(PAGE, api)
    expect(await screen.findByRole('region', { name: 'Life events' })).toBeDefined()
    fireEvent.click(await within(await section()).findByRole('button', { name: 'Try again' }))
    expect(await pictures()).toHaveLength(2)
  })
})

describe('documents on the person page', () => {
  const letter = async () =>
    within(await section()).findByRole('button', { name: /^Letter from the mill/ })

  it('are listed with their date and size, and say they open in a new tab', async () => {
    renderApp(PAGE, photosApi())
    const documents = await within(await section()).findByRole('list', { name: 'Documents' })
    expect(documents.textContent).toContain('1899')
    expect(documents.textContent).toContain('2.4 MB')
    expect((await letter()).textContent).toContain('opens in a new tab')
  })

  it('have a page with their details', async () => {
    renderApp(PAGE, photosApi())
    const link = await within(await section()).findByRole('link', {
      name: 'Details of Letter from the mill',
    })
    expect(link.getAttribute('href')).toBe(`/trees/${TREE}/media/${LETTER}?person=${PARENT_A}`)
  })

  it('open in a tab made at once, so that it is not blocked, with a link made when pressed', async () => {
    const replace = vi.fn()
    const tab = { opener: window as Window | null, location: { replace }, close: vi.fn() }
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window)
    const api = photosApi()
    renderApp(PAGE, api)
    fireEvent.click(await letter())
    expect(open).toHaveBeenCalledWith('', '_blank')
    expect(tab.opener).toBeNull()
    await waitFor(() => {
      expect(replace).toHaveBeenCalledWith(`https://media.example.com/${fileOf(LETTER)}/original?1`)
    })
  })

  it('close the tab and say so when they cannot be opened', async () => {
    const tab = { opener: null, location: { replace: vi.fn() }, close: vi.fn() }
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window)
    renderApp(
      PAGE,
      photosApi('viewer', { fetchFileLinks: () => Promise.reject(new ApiError(500, 'failed')) }),
    )
    fireEvent.click(await letter())
    const alert = await within(await section()).findByRole('alert')
    expect(alert.textContent).toBe("We couldn't open this document. Please try again.")
    expect(tab.close).toHaveBeenCalled()
  })
})

describe('adding from the person page', () => {
  const add = { name: 'Add photos or documents' }

  it.each<Role>(['editor', 'owner'])('is offered to an %s, even with none yet', async (role) => {
    renderApp(PAGE, photosApi(role, { fetchPerson: () => Promise.resolve(ivy()) }))
    const link = within(await section()).getByRole('link', add)
    expect(link.getAttribute('href')).toBe(`${PAGE}/photos/new`)
  })

  it("isn't offered to a viewer", async () => {
    renderApp(PAGE, photosApi())
    await pictures()
    expect(screen.queryByRole('link', add)).toBeNull()
  })

  it('has its own address for each person', async () => {
    renderApp(
      `/trees/${TREE}/people/${CHILD}`,
      photosApi('editor', { fetchPerson: () => Promise.resolve({ ...ivy(), id: CHILD }) }),
    )
    const link = within(await section()).getByRole('link', add)
    expect(link.getAttribute('href')).toBe(`/trees/${TREE}/people/${CHILD}/photos/new`)
  })
})
