import type { Role } from '@dendrogeny/domain'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api.ts'
import { PARENT_A, PARENT_B, pending, TREE } from '../testing/fake-api.ts'
import {
  ENTRY,
  FAIR,
  fileOf,
  LETTER,
  linkedApi,
  MILL,
  photosApi,
  withMainPhoto,
} from '../testing/photos.ts'
import { renderApp, stubBrowser } from '../testing/render-app.tsx'

// The page of one photo or document (#239), in the whole app. Made-up people and files.

const page = (mediaId: string, personId?: string) =>
  `/trees/${TREE}/media/${mediaId}${personId === undefined ? '' : `?person=${personId}`}`
const PERSON_PAGE = `/trees/${TREE}/people/${PARENT_A}`
const heading = (name: string) => screen.findByRole('heading', { level: 1, name })
const picture = () => screen.findByRole<HTMLImageElement>('img', { name: /^Photo of/ })
const button = (name: string) => screen.findByRole<HTMLButtonElement>('button', { name })

beforeEach(() => {
  stubBrowser()
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe = vi.fn()
      disconnect = vi.fn()
    },
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('the page of a photo', () => {
  it('shows it large, with its title, date, place, note and who is in it', async () => {
    renderApp(page(MILL), photosApi())
    await heading('Outside the mill')
    await waitFor(async () => {
      expect((await picture()).src).toBe(`https://media.example.com/${fileOf(MILL)}/preview`)
    })
    expect((await picture()).alt).toBe('Photo of Ivy Larkspur and Rowan Larkspur')
    for (const text of ['about 1890', 'Little Fenwick', 'By the wheel.']) {
      expect(await screen.findByText(text)).toBeDefined()
    }
    const people = within(screen.getByRole('list', { name: 'In this photo' }))
    expect(
      people.getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual([
      [expect.stringContaining('Ivy Larkspur'), PERSON_PAGE],
      [expect.stringContaining('Rowan Larkspur'), `/trees/${TREE}/people/${PARENT_B}`],
    ])
  })

  it('says which families and sources it is linked to (#242)', async () => {
    renderApp(page(FAIR), linkedApi())
    const families = within(await screen.findByRole('list', { name: 'Families' }))
    expect(families.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      PERSON_PAGE,
      `/trees/${TREE}/people/${PARENT_B}`,
    ])
    expect(screen.queryByRole('list', { name: 'Sources' })).toBeNull()
    cleanup()

    renderApp(page(LETTER), linkedApi())
    const sources = await screen.findByRole('list', { name: 'Sources' })
    await waitFor(() => {
      expect(sources.textContent).toBe('Mill register')
    })
  })

  it("never puts its title in the browser's tab, which its history keeps", async () => {
    renderApp(page(MILL), photosApi())
    await heading('Outside the mill')
    expect(document.title).toBe('Photo · Example Family Tree')
  })

  it('says when nothing has this address', async () => {
    renderApp(page(ENTRY), photosApi())
    await heading('Photo or document not found')
    expect(screen.getByRole('link', { name: 'Back to the tree' })).toBeDefined()
  })

  it('goes back to the person it was opened from', async () => {
    renderApp(page(MILL, PARENT_B), photosApi())
    const back = await screen.findByRole('link', { name: 'Back to Rowan Larkspur' })
    expect(back.getAttribute('href')).toBe(`/trees/${TREE}/people/${PARENT_B}`)
  })
})

describe('going through the photos of the person it was opened from', () => {
  it('goes to the next and previous by button, in their order, past documents', async () => {
    const { history } = renderApp(page(MILL, PARENT_A), photosApi())
    expect(await screen.findByText('1 of 3')).toBeDefined()
    expect((await button('Previous photo')).getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(await button('Next photo'))
    await heading('Photo')
    expect(history.location.href).toBe(page(FAIR, PARENT_A))
    expect(screen.getByText('2 of 3')).toBeDefined()
    fireEvent.click(await button('Next photo'))
    await heading('Harvest')
    expect((await button('Next photo')).getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(await button('Previous photo'))
    await heading('Photo')
  })

  it('goes by arrow key, except while typing', async () => {
    const { history } = renderApp(page(MILL, PARENT_A), photosApi())
    await screen.findByText('1 of 3')
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Search people' }), {
      key: 'ArrowRight',
    })
    expect(history.location.href).toBe(page(MILL, PARENT_A))
    fireEvent.keyDown(document.body, { key: 'ArrowRight' })
    await screen.findByText('2 of 3')
    fireEvent.keyDown(document.body, { key: 'ArrowLeft' })
    await screen.findByText('1 of 3')
    fireEvent.keyDown(document.body, { key: 'ArrowRight', altKey: true })
    expect(history.location.href).toBe(page(MILL, PARENT_A))
  })

  it('goes by swiping across, and not by scrolling or pinching', async () => {
    const { history } = renderApp(page(MILL, PARENT_A), photosApi())
    await screen.findByText('1 of 3')
    const at = (clientX: number, clientY: number) => ({ identifier: 1, clientX, clientY })
    const swipe = async (from: [number, number], to: [number, number], fingers = 1) => {
      const image = await picture()
      const touches = Array.from({ length: fingers }, () => at(...from))
      fireEvent.touchStart(image, { touches, changedTouches: touches })
      fireEvent.touchEnd(image, { touches: [], changedTouches: [at(...to)] })
    }
    await swipe([300, 200], [290, 60])
    await swipe([300, 200], [270, 200])
    await swipe([300, 200], [100, 200], 2)
    expect(history.location.href).toBe(page(MILL, PARENT_A))
    await swipe([300, 200], [150, 220])
    await screen.findByText('2 of 3')
    await swipe([100, 200], [250, 190])
    await screen.findByText('1 of 3')
  })

  it('takes one press of Back to leave, however many were looked at', async () => {
    const { history } = renderApp(PERSON_PAGE, photosApi())
    fireEvent.click(await screen.findByRole('link', { name: /Outside the mill/ }))
    fireEvent.click(await button('Next photo'))
    await screen.findByText('2 of 3')
    history.back()
    await heading('Ivy Larkspur')
  })

  it("isn't offered when it was opened from no one, or from its only photo", async () => {
    renderApp(page(MILL), photosApi())
    await heading('Outside the mill')
    await picture()
    expect(screen.queryByRole('button', { name: 'Next photo' })).toBeNull()
    cleanup()
    renderApp(page(MILL, PARENT_B), photosApi())
    await screen.findByRole('link', { name: 'Back to Rowan Larkspur' })
    await picture()
    expect(screen.queryByRole('button', { name: 'Next photo' })).toBeNull()
  })
})

describe('the page of a document', () => {
  it('opens it in a new tab, and says who it is about', async () => {
    const replace = vi.fn()
    const tab = { opener: null, location: { replace }, close: vi.fn() }
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window)
    renderApp(page(LETTER, PARENT_A), photosApi())
    await heading('Letter from the mill')
    expect(document.title).toBe('Document · Example Family Tree')
    expect(screen.getByText('PDF, 2.4 MB')).toBeDefined()
    expect(screen.getByRole('list', { name: 'About' })).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Next photo' })).toBeNull()
    fireEvent.click(await button('Open the document (opens in a new tab)'))
    await waitFor(() => {
      expect(replace).toHaveBeenCalledWith(`https://media.example.com/${fileOf(LETTER)}/original`)
    })
  })
})

describe('downloading the original', () => {
  it('is for any member, named by its title', async () => {
    const api = photosApi('viewer', { downloadFile: () => Promise.resolve(new Blob(['photo'])) })
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: () => 'blob:made-up', revokeObjectURL: vi.fn() }),
    )
    const clicked: [string, string][] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click(
      this: HTMLAnchorElement,
    ) {
      clicked.push([this.href, this.download])
    })
    renderApp(page(MILL), api)
    fireEvent.click(await button('Download'))
    await waitFor(() => {
      expect(clicked).toEqual([['blob:made-up', 'Outside the mill.jpg']])
    })
    expect(api.downloadFile).toHaveBeenCalledWith(
      `https://media.example.com/${fileOf(MILL)}/original`,
    )
  })

  it('says when it failed', async () => {
    renderApp(
      page(MILL),
      photosApi('viewer', { downloadFile: () => Promise.reject(new ApiError(403, 'no')) }),
    )
    fireEvent.click(await button('Download'))
    expect((await screen.findByRole('alert')).textContent).toMatch(/couldn't download/)
  })
})

describe('changing it', () => {
  it.each<Role>(['editor', 'owner'])('is offered to an %s', async (role) => {
    renderApp(page(MILL, PARENT_A), photosApi(role))
    const edit = await screen.findByRole('link', { name: 'Edit' })
    expect(edit.getAttribute('href')).toBe(`/trees/${TREE}/media/${MILL}/edit?person=${PARENT_A}`)
    expect(await button('Delete')).toBeDefined()
  })

  it("isn't offered to a viewer", async () => {
    renderApp(page(MILL), photosApi())
    await button('Download')
    expect(screen.queryByRole('link', { name: 'Edit' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull()
  })
})

describe('using it as a main photo (#240)', () => {
  const offer = () => screen.queryByRole('link', { name: /^Use as main photo/ })

  it('is offered to an editor, for the person it was opened from', async () => {
    renderApp(page(MILL, PARENT_A), photosApi('editor'))
    const link = await screen.findByRole('link', {
      name: 'Use as main photo of Ivy Larkspur',
    })
    expect(link.getAttribute('href')).toBe(`${PERSON_PAGE}/main-photo?photo=${MILL}`)
  })

  it.each([
    ['a viewer', page(MILL, PARENT_A), 'viewer'],
    ['a document', page(LETTER, PARENT_A), 'editor'],
    ['a photo opened from no one', page(MILL), 'editor'],
    ['someone it is not of', page(FAIR, PARENT_B), 'editor'],
  ] as const)("isn't offered for %s", async (_, address, role) => {
    renderApp(address, photosApi(role))
    await button('Download')
    await screen.findByRole('list', { name: /^(In this photo|About)$/ })
    expect(offer()).toBeNull()
  })
})

describe('deleting it', () => {
  const ask = async () => {
    fireEvent.click(await button('Delete'))
    return within(await screen.findByRole('dialog', { name: 'Delete this photo?' }))
  }

  it('asks first, saying whose pages it leaves and how to get it back', async () => {
    const api = photosApi('editor')
    renderApp(page(MILL, PARENT_A), api)
    const dialog = await ask()
    expect(dialog.getByText(/Ivy Larkspur and Rowan Larkspur/)).toBeDefined()
    expect(dialog.getByText(/30 days/)).toBeDefined()
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
    expect(api.saveChanges).not.toHaveBeenCalled()
  })

  it('says which families and sources it leaves (#242)', async () => {
    renderApp(page(FAIR), linkedApi('editor'))
    expect(
      (await ask()).getByText(
        'It will no longer be with the family of Ivy Larkspur and Rowan Larkspur.',
      ),
    ).toBeDefined()
  })

  it('says first that a main photo cropped from it stays (#240)', async () => {
    renderApp(page(MILL, PARENT_A), withMainPhoto('editor'))
    expect((await ask()).getByText('The main photo of Ivy Larkspur stays.')).toBeDefined()
    cleanup()

    renderApp(page(FAIR, PARENT_A), withMainPhoto('editor'))
    expect((await ask()).queryByText(/main photo/)).toBeNull()
  })

  it("goes back to the person, who says it's deleted and how to undo it", async () => {
    const api = photosApi('editor')
    const { history } = renderApp(page(MILL, PARENT_A), api)
    fireEvent.click((await ask()).getByRole('button', { name: 'Delete the photo' }))
    await heading('Ivy Larkspur')
    expect(history.location.pathname).toBe(PERSON_PAGE)
    expect(screen.getByText('The photo is deleted.')).toBeDefined()
    expect(
      screen.getByRole('link', { name: 'See what changed, or undo it' }).getAttribute('href'),
    ).toBe(`/trees/${TREE}/history/${ENTRY}`)
    expect(api.saveChanges.mock.calls[0]?.[2]).toEqual([
      { action: 'delete', type: 'media', id: MILL, version: 3 },
    ])
    expect(api.fetchGraph).toHaveBeenCalledTimes(2)
  })

  it('stops when someone else changed it just now', async () => {
    const conflict = new ApiError(409, 'changed', 'conflict', [
      { type: 'media', id: MILL, reason: 'changed', currentVersion: 4 },
    ])
    renderApp(page(MILL), photosApi('editor', { saveChanges: () => Promise.reject(conflict) }))
    const dialog = await ask()
    fireEvent.click(dialog.getByRole('button', { name: 'Delete the photo' }))
    expect((await dialog.findByRole('alert')).textContent).toMatch(
      /^Someone else changed this photo just now/,
    )
  })

  it("can't be pressed twice", async () => {
    renderApp(page(MILL), photosApi('editor', { saveChanges: () => pending() }))
    const dialog = await ask()
    fireEvent.click(dialog.getByRole('button', { name: 'Delete the photo' }))
    expect(
      (await dialog.findByRole<HTMLButtonElement>('button', { name: 'Deleting…' })).disabled,
    ).toBe(true)
  })
})
