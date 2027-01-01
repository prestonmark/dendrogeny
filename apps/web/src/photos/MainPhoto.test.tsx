import type { Role } from '@dendrogeny/domain'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CHILD, PARENT_A, PARENT_B, TREE } from '../testing/fake-api.ts'
import { MAIN, photosApi, withMainPhoto } from '../testing/photos.ts'
import { renderApp, stubBrowser } from '../testing/render-app.tsx'

// Where a main photo shows (#240): on the person's page, in search and in lists of relatives.
// Made-up people and files.

const page = (personId: string) => `/trees/${TREE}/people/${personId}`
const MAIN_URL = `https://media.example.com/${MAIN.fileId}/small`
const heading = (name: string) => screen.findByRole('heading', { level: 1, name })
/** Every main photo in part of the page, by what it shows. */
const faces = (within: ParentNode) =>
  [...within.querySelectorAll<HTMLImageElement>('[data-main-photo] img')].map(({ src }) => src)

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

describe("on the person's page", () => {
  it('shows it beside their name, described for someone who cannot see it', async () => {
    renderApp(page(PARENT_A), withMainPhoto())
    await heading('Ivy Larkspur')
    const picture = await screen.findByRole<HTMLImageElement>('img', {
      name: 'Main photo of Ivy Larkspur',
    })
    await waitFor(() => {
      expect(picture.src).toBe(MAIN_URL)
    })
  })

  it('shows nothing in its place for someone without one', async () => {
    renderApp(page(CHILD), photosApi())
    await heading('Wren Larkspur')
    expect(document.querySelector('[data-main-photo]')).toBeNull()
  })

  it('shows as if there were none when it cannot be loaded', async () => {
    renderApp(
      page(PARENT_A),
      withMainPhoto('viewer', { fetchFileLinks: () => Promise.reject(new Error('Offline')) }),
    )
    await heading('Ivy Larkspur')
    await waitFor(() => {
      expect(document.querySelector('[data-main-photo]')).toBeNull()
    })
  })
})

describe('in lists of relatives', () => {
  it.each([
    ['a parent', CHILD, 'Parents'],
    ['a partner', PARENT_B, 'Partners and children'],
  ])('shows it beside %s, and nothing beside the others', async (_, personId, list) => {
    renderApp(page(personId), withMainPhoto())
    const relatives = await screen.findByRole('list', { name: list })
    await waitFor(() => {
      expect(faces(relatives)).toEqual([MAIN_URL])
    })
    // The name beside it says who it is, so the link and picture don't say it twice.
    expect(within(relatives).getByRole('link', { name: /^Ivy Larkspur/ })).toBeDefined()
    expect(within(relatives).queryByRole('img')).toBeNull()
  })
})

describe('in search results', () => {
  it('shows it beside a match in the header', async () => {
    renderApp(page(CHILD), withMainPhoto())
    await heading('Wren Larkspur')
    const box = screen.getByRole('combobox', { name: 'Search people' })
    fireEvent.focus(box)
    fireEvent.change(box, { target: { value: 'Larkspur' } })
    const ivy = await screen.findByRole('option', { name: /^Ivy Larkspur/ })
    await waitFor(() => {
      expect(faces(ivy)).toEqual([MAIN_URL])
    })
    expect(faces(screen.getByRole('option', { name: /^Rowan Larkspur/ }))).toEqual([])
  })
})

describe('choosing or changing it, from their page', () => {
  const link = (name: string) => screen.queryByRole('link', { name })
  const ready = () => screen.findByRole('list', { name: 'Photos' })

  it.each<Role>(['editor', 'owner'])('is offered to an %s', async (role) => {
    renderApp(page(PARENT_A), photosApi(role))
    await ready()
    expect(link('Choose a main photo')?.getAttribute('href')).toBe(`${page(PARENT_A)}/main-photo`)
    cleanup()

    renderApp(page(PARENT_A), withMainPhoto(role))
    await ready()
    expect(link('Change or remove the main photo')).not.toBeNull()
    expect(link('Choose a main photo')).toBeNull()
  })

  it("isn't offered to a viewer, nor for someone with no photos", async () => {
    renderApp(page(PARENT_A), withMainPhoto())
    await ready()
    expect(link('Change or remove the main photo')).toBeNull()
    cleanup()

    renderApp(page(CHILD), photosApi('editor'))
    await screen.findByRole('link', { name: 'Add photos or documents' })
    expect(link('Choose a main photo')).toBeNull()
  })
})
