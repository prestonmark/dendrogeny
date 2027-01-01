import type { MediaSummary, Role } from '@dendrogeny/domain'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api.ts'
import { GRAPH, PARENT_A, PARENT_B, TREE } from '../testing/fake-api.ts'
import { ENTRY, FAIR, fileOf, HARVEST, LETTER, linkedApi, MILL } from '../testing/photos.ts'
import { renderApp, stubBrowser } from '../testing/render-app.tsx'

// Every photo and document in the tree (#242), in the whole app. Made-up people and files.

const PAGE = `/trees/${TREE}/media`
const HEADING = 'Photos and documents'
const heading = (name: string) => screen.findByRole('heading', { level: 1, name })
const list = () => screen.findByRole('list', { name: HEADING })
/** What's listed, by the address of each one's page. */
const listed = async () =>
  within(await list())
    .getAllByRole<HTMLAnchorElement>('link')
    .map((link) => new URL(link.href).pathname.split('/').at(-1))
const choose = (label: string, option: string) => {
  const box = screen.getByRole<HTMLSelectElement>('combobox', { name: label })
  const value = within(box).getByRole<HTMLOptionElement>('option', { name: option }).value
  fireEvent.change(box, { target: { value } })
}
const searchBox = () => screen.getByRole<HTMLInputElement>('searchbox')
const search = (text: string) => {
  fireEvent.change(searchBox(), { target: { value: text } })
}

/** Plenty of photos, each added a minute after the one before. */
const many = (count: number): MediaSummary[] =>
  Array.from({ length: count }, (_, n) => ({
    id: `77777777-7777-4777-8777-${String(n).padStart(12, '0')}`,
    fileId: `88888888-8888-4888-8888-${String(n).padStart(12, '0')}`,
    format: 'jpeg',
    size: 9,
    title: `Photo ${String(n)}`,
    addedAt: new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString(),
  }))
const withMany = (count: number) =>
  linkedApi('viewer', {
    fetchMedia: () => Promise.resolve({ treeVersion: GRAPH.treeVersion, media: many(count) }),
  })

beforeEach(() => {
  stubBrowser()
  // Everything is near the screen.
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      callback: (entries: { isIntersecting: boolean }[]) => void
      constructor(callback: typeof this.callback) {
        this.callback = callback
      }
      observe() {
        this.callback([{ isIntersecting: true }])
      }
      disconnect = vi.fn()
    },
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('the page', () => {
  it.each<Role>(['viewer', 'editor', 'owner'])('is in the Tree menu of a %s', async (role) => {
    const { history } = renderApp(`/trees/${TREE}/history`, linkedApi(role))
    fireEvent.click(await screen.findByRole('button', { name: 'Tree' }))
    fireEvent.click(screen.getByRole('link', { name: HEADING }))
    await heading(HEADING)
    expect(history.location.pathname).toBe(PAGE)
  })

  it('shows everything, newest first, each leading to its page', async () => {
    renderApp(PAGE, linkedApi())
    expect(await listed()).toEqual([HARVEST, LETTER, FAIR, MILL])
    expect(screen.getByText('4 photos and documents')).toBeDefined()
    const [harvest, letter, fair, mill] = within(await list()).getAllByRole('listitem')
    expect(harvest?.textContent).toContain('Harvest')
    expect(harvest?.textContent).toContain('1850')
    expect(letter?.textContent).toContain('Letter from the mill')
    expect(letter?.textContent).toContain('PDF')
    // Who each is linked to, so that one without a title can be told from others.
    expect(mill?.textContent).toContain('Ivy Larkspur')
    expect(fair?.textContent).toContain('Ivy Larkspur and Rowan Larkspur')
    await waitFor(() => {
      expect(mill?.querySelector('img')?.src).toBe(
        `https://media.example.com/${fileOf(MILL)}/small`,
      )
    })
  })

  it('shows 24 at a time, and moves the keyboard to the first of the next', async () => {
    renderApp(PAGE, withMany(30))
    expect(await listed()).toHaveLength(24)
    expect(screen.getByText('Showing 24 of 30 photos and documents')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
    expect(await listed()).toHaveLength(30)
    expect(document.activeElement).toBe(within(await list()).getAllByRole('link')[24])
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull()
  })

  it('says when there are none yet', async () => {
    const none = () => Promise.resolve({ treeVersion: GRAPH.treeVersion, media: [] })
    renderApp(PAGE, linkedApi('viewer', { fetchMedia: none }))
    expect(await screen.findByText('This tree has no photos or documents yet.')).toBeDefined()
    expect(screen.queryByRole('searchbox')).toBeNull()
  })

  it('can be tried again when it fails to load', async () => {
    const api = linkedApi()
    api.fetchMedia.mockRejectedValueOnce(new ApiError(500, 'no'))
    renderApp(PAGE, api)
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(await listed()).toHaveLength(4)
  })
})

describe('sorting, narrowing and searching', () => {
  it('sorts by date taken', async () => {
    renderApp(PAGE, linkedApi())
    await list()
    choose('Sort by', 'Date taken, oldest first')
    expect(await listed()).toEqual([HARVEST, MILL, LETTER, FAIR])
  })

  it.each([
    ['Photos', [HARVEST, FAIR, MILL]],
    ['Documents', [LETTER]],
    ['Linked to no one', [HARVEST]],
  ])('narrows to %s', async (option, found) => {
    renderApp(PAGE, linkedApi())
    await list()
    choose('Show', option)
    expect(await listed()).toEqual(found)
  })

  it('searches by title, place or person as it is typed, and says how many', async () => {
    renderApp(PAGE, linkedApi())
    await list()
    search('mill')
    expect(await listed()).toEqual([LETTER, MILL])
    expect(screen.getByText('2 photos and documents')).toBeDefined()
    search('rowan')
    expect(await listed()).toEqual([FAIR])
    expect(screen.getByText('1 photo or document')).toBeDefined()
  })

  it('says when nothing matches, with one button back to everything', async () => {
    renderApp(PAGE, linkedApi())
    await list()
    choose('Show', 'Documents')
    search('zebra')
    expect(screen.getByText('No photos or documents match.')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Show everything' }))
    expect(await listed()).toHaveLength(4)
    expect(searchBox().value).toBe('')
  })

  it('never puts what was typed in the address, which browser history keeps', async () => {
    const { history } = renderApp(PAGE, linkedApi())
    await list()
    search('Ivy')
    await listed()
    expect(history.location.href).toBe(PAGE)
    expect(document.title).toBe(`${HEADING} · Example Family Tree`)
  })
})

describe('going to one and back', () => {
  it('goes on to the next photo as they were listed, and comes back to the same place', async () => {
    renderApp(PAGE, linkedApi())
    await list()
    choose('Sort by', 'Date taken, oldest first')
    search('i')
    expect(await listed()).toEqual([MILL, FAIR])
    fireEvent.click(within(await list()).getAllByRole('link')[0] ?? document.body)
    await heading('Outside the mill')
    expect(screen.getByText('1 of 2')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Next photo' }))
    await heading('Photo')
    fireEvent.click(screen.getByRole('link', { name: 'Back to all photos and documents' }))
    expect(await listed()).toEqual([MILL, FAIR])
    expect(searchBox().value).toBe('i')
  })

  it('goes through them all, newest first, when opened from a link', async () => {
    renderApp(`${PAGE}/${HARVEST}?from=all`, linkedApi())
    await heading('Harvest')
    // The document between them isn't a photo.
    expect(await screen.findByText('1 of 3')).toBeDefined()
  })

  it('comes back after deleting one, saying so and how to undo it', async () => {
    const { history } = renderApp(`${PAGE}/${MILL}?from=all`, linkedApi('editor'))
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Delete the photo' }))
    await heading(HEADING)
    expect(history.location.pathname).toBe(PAGE)
    expect(screen.getByText('The photo is deleted.')).toBeDefined()
    expect(
      screen.getByRole('link', { name: 'See what changed, or undo it' }).getAttribute('href'),
    ).toBe(`/trees/${TREE}/history/${ENTRY}`)
  })
})

describe('adding there', () => {
  it.each<Role>(['editor', 'owner'])('is offered to an %s', async (role) => {
    renderApp(PAGE, linkedApi(role))
    const link = await screen.findByRole('link', { name: 'Add photos or documents' })
    expect(link.getAttribute('href')).toBe(`${PAGE}/new`)
  })

  it("isn't offered to a viewer", async () => {
    renderApp(PAGE, linkedApi())
    await list()
    expect(screen.queryByRole('link', { name: 'Add photos or documents' })).toBeNull()
  })
})

describe('photos of a family, and a source’s documents', () => {
  const personPage = (personId: string) => `/trees/${TREE}/people/${personId}`

  it.each([
    [PARENT_A, 'Rowan Larkspur'],
    [PARENT_B, 'Ivy Larkspur'],
  ])('show with that family, on each partner’s page', async (person, other) => {
    renderApp(personPage(person), linkedApi())
    const theirs = await screen.findByRole('list', { name: `Photos and documents with ${other}` })
    const links = within(theirs).getAllByRole<HTMLAnchorElement>('link')
    expect(links.map((link) => new URL(link.href).pathname)).toEqual([`${PAGE}/${FAIR}`])
  })

  it('goes on through that family’s photos, and back to the person', async () => {
    const api = linkedApi('viewer', {
      fetchFamily: (_token, _tree, familyId) =>
        Promise.resolve({
          id: familyId,
          partners: [PARENT_A],
          children: [],
          media: [FAIR, MILL],
          version: 1,
        }),
    })
    renderApp(personPage(PARENT_A), api)
    const theirs = await screen.findByRole('list', { name: /^Photos and documents with/ })
    fireEvent.click(within(theirs).getAllByRole('link')[0] ?? document.body)
    await heading('Photo')
    expect(await screen.findByText('1 of 2')).toBeDefined()
    expect(screen.getByRole('link', { name: 'Back to Ivy Larkspur' })).toBeDefined()
  })

  it('show with the source’s citations', async () => {
    renderApp(personPage(PARENT_A), linkedApi())
    const sources = await screen.findByRole('region', { name: 'Sources' })
    const files = await within(sources).findByRole('list', {
      name: 'Photos and documents of Mill register',
    })
    expect(files.textContent).toContain('Letter from the mill')
  })
})
