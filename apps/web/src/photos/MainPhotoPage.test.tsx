import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type Api } from '../api.ts'
import { PARENT_A, PARENT_B, TREE, UNNAMED } from '../testing/fake-api.ts'
import {
  FAIR,
  fileOf,
  HARVEST,
  LETTER,
  MAIN,
  MILL,
  photosApi,
  withMainPhoto,
} from '../testing/photos.ts'
import { renderApp, stubBrowser } from '../testing/render-app.tsx'
import { prepareCrop, type PreparedFile } from './prepare.ts'

// Choosing, cropping, changing and removing a main photo (#240), in the whole app. Made-up people
// and files. Cutting the picture needs a real browser: see e2e/main-photo.spec.ts.

vi.mock(import('./prepare.ts'), async (importOriginal) => ({
  ...(await importOriginal()),
  prepareCrop: vi.fn(),
}))

const PERSON_PAGE = `/trees/${TREE}/people/${PARENT_A}`
const PAGE = `${PERSON_PAGE}/main-photo`
const CROP = `${PAGE}?photo=${MILL}`
const NEW_FILE = '66666666-6666-4666-8666-000000000999'
const HEADING = 'Main photo'

const heading = (name: string) => screen.findByRole('heading', { level: 1, name })
const button = (name: string) => screen.findByRole<HTMLButtonElement>('button', { name })
const press = async (name: string) => {
  fireEvent.click(await button(name))
}

const face = new Blob(['face'], { type: 'image/jpeg' })
const CUT: PreparedFile = {
  ok: true,
  format: 'jpeg',
  width: 400,
  height: 400,
  versions: { original: face, preview: face, small: face },
}

/** What saving needs, besides what the page shows. */
function saving(overrides: Partial<Api> = {}): Partial<Api> {
  const link = { url: 'https://media.example.com/', fields: {} }
  return {
    downloadFile: () => Promise.resolve(new Blob(['photo'])),
    startFileUpload: () =>
      Promise.resolve({
        fileId: NEW_FILE,
        uploads: { original: link, preview: link, small: link },
        expiresAt: '2026-12-31T10:15:00.000Z',
      }),
    uploadToStorage: () => Promise.resolve(),
    checkFile: () => Promise.resolve({ fileId: NEW_FILE, format: 'jpeg', size: face.size }),
    ...overrides,
  }
}

beforeEach(() => {
  stubBrowser()
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe = vi.fn()
      disconnect = vi.fn()
    },
  )
  vi.mocked(prepareCrop).mockResolvedValue(CUT)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.mocked(prepareCrop).mockReset()
})

describe('choosing a photo', () => {
  it("offers each of the person's photos, and none of their documents", async () => {
    renderApp(PAGE, photosApi('editor'))
    await heading(HEADING)
    const list = within(await screen.findByRole('list', { name: 'Their photos' }))
    expect(list.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(
      [MILL, FAIR, HARVEST].map((mediaId) => `${PAGE}?photo=${mediaId}`),
    )
    // Never a name: browser history is kept on disk.
    expect(document.title).toBe('Main photo · Example Family Tree')
  })

  it('shows a viewer who can choose, without the photos', async () => {
    renderApp(PAGE, photosApi())
    await heading(HEADING)
    expect(
      screen.getByText('Only editors and owners can choose a main photo in this tree.'),
    ).toBeDefined()
    expect(screen.queryByRole('list', { name: 'Their photos' })).toBeNull()
  })

  it('says when no one has this address, and when they have no photos', async () => {
    renderApp(`/trees/${TREE}/people/nobody/main-photo`, photosApi('editor'))
    await heading('Person not found')
    cleanup()
    renderApp(
      `/trees/${TREE}/people/${UNNAMED}/main-photo`,
      photosApi('editor', {
        fetchPerson: () =>
          Promise.resolve({ id: UNNAMED, sex: 'unknown', names: [], media: [LETTER], version: 1 }),
      }),
    )
    expect(await screen.findByText(/^They have no photos yet/)).toBeDefined()
    expect(screen.getByRole('link', { name: 'Add photos or documents' })).toBeDefined()
  })

  it.each([
    ['a document', LETTER, PARENT_A],
    ['a photo of someone else', HARVEST, PARENT_B],
  ])('goes back to choosing when the address names %s', async (_, mediaId, personId) => {
    renderApp(`/trees/${TREE}/people/${personId}/main-photo?photo=${mediaId}`, photosApi('editor'))
    expect(await screen.findByRole('list', { name: 'Their photos' })).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
  })
})

// The photo is 300 by 200 pixels.
describe('cropping it', () => {
  const frame = () => screen.findByRole('application', { name: 'The part to use' })
  const size = () => screen.getByRole<HTMLInputElement>('slider', { name: 'Size' })
  /** Where the square is, in the photo's pixels. */
  const place = async () => {
    const { left, top, width } = (await frame()).style
    return [
      Math.round((parseFloat(left) / 100) * 300),
      Math.round((parseFloat(top) / 100) * 200),
      Math.round((parseFloat(width) / 100) * 300),
    ]
  }

  it('starts with a square in the middle', async () => {
    renderApp(CROP, photosApi('editor'))
    const [x = 0, y = 0, across = 0] = await place()
    expect(x * 2 + across).toBe(300)
    expect(y * 2 + across).toBe(200)
    expect(size().value).toBe(String(across))
  })

  it('moves by arrow key, further with Shift, and stops at the edge', async () => {
    renderApp(CROP, photosApi('editor'))
    const square = await frame()
    expect(square.tabIndex).toBe(0)
    const [x = 0, y = 0, across = 0] = await place()
    fireEvent.keyDown(square, { key: 'ArrowRight' })
    fireEvent.keyDown(square, { key: 'ArrowUp' })
    const [x1 = 0, y1 = 0] = await place()
    expect(x1).toBeGreaterThan(x)
    expect(y1).toBeLessThan(y)
    fireEvent.keyDown(square, { key: 'ArrowRight', shiftKey: true })
    expect(((await place())[0] ?? 0) - x1).toBeGreaterThan(x1 - x)
    for (let times = 0; times < 200; times += 1) fireEvent.keyDown(square, { key: 'ArrowDown' })
    expect((await place())[1]).toBe(200 - across)
  })

  it('changes size with the slider, or plus and minus on the square', async () => {
    renderApp(CROP, photosApi('editor'))
    const square = await frame()
    fireEvent.change(size(), { target: { value: '200' } })
    expect((await place())[2]).toBe(200)
    expect([size().min, size().max]).toEqual(['80', '200'])
    fireEvent.keyDown(square, { key: '-' })
    expect((await place())[2]).toBeLessThan(200)
    fireEvent.keyDown(square, { key: '+' })
    expect((await place())[2]).toBe(200)
  })

  it('moves by dragging, and by a button for each way', async () => {
    renderApp(CROP, photosApi('editor'))
    const square = await frame()
    // The photo is shown at half its size.
    vi.spyOn(square.parentElement as HTMLElement, 'getBoundingClientRect').mockReturnValue({
      width: 150,
      height: 100,
    } as DOMRect)
    const [x = 0, y = 0] = await place()
    fireEvent.pointerDown(square, { pointerId: 1, clientX: 50, clientY: 50, button: 0 })
    fireEvent.pointerMove(square, { pointerId: 1, clientX: 60, clientY: 45 })
    fireEvent.pointerUp(square, { pointerId: 1, clientX: 60, clientY: 45 })
    expect((await place()).slice(0, 2)).toEqual([x + 20, y - 10])
    // Letting go ends it.
    fireEvent.pointerMove(square, { pointerId: 1, clientX: 10, clientY: 10 })
    expect((await place()).slice(0, 2)).toEqual([x + 20, y - 10])

    await press('Move left')
    await press('Move down')
    const [x2 = 0, y2 = 0] = await place()
    expect(x2).toBeLessThan(x + 20)
    expect(y2).toBeGreaterThan(y - 10)
  })

  it('cuts out that part, keeps it, and goes back to the person, who says so', async () => {
    const api = photosApi('editor', saving())
    const { history } = renderApp(CROP, api)
    fireEvent.keyDown(await frame(), { key: 'ArrowRight' })
    const [x, y, across] = await place()
    await press('Save')
    await heading('Ivy Larkspur')
    expect(history.location.pathname).toBe(PERSON_PAGE)
    expect(screen.getByText('The main photo is saved.')).toBeDefined()

    const [[, crop, photo] = []] = vi.mocked(prepareCrop).mock.calls
    expect(crop).toEqual({ x, y, size: across })
    expect(photo).toMatchObject({ width: 300, height: 200 })
    expect(api.downloadFile).toHaveBeenCalledWith(
      `https://media.example.com/${fileOf(MILL)}/preview`,
    )
    expect(api.saveChanges.mock.calls[0]?.[2]).toMatchObject([
      {
        action: 'update',
        type: 'person',
        version: 1,
        record: {
          id: PARENT_A,
          media: [MILL, LETTER, FAIR, HARVEST],
          mainPhoto: { fileId: NEW_FILE, size: face.size, mediaId: MILL },
        },
      },
    ])
    expect(api.fetchGraph).toHaveBeenCalledTimes(2)
  })

  it('says when it failed, and tries again without sending the picture twice', async () => {
    const api = photosApi('editor', saving())
    api.saveChanges.mockRejectedValueOnce(new Error('Offline'))
    renderApp(CROP, api)
    await frame()
    await press('Save')
    expect((await screen.findByRole('alert')).textContent).toMatch(/couldn't save/)
    await press('Save')
    await heading('Ivy Larkspur')
    expect(api.startFileUpload).toHaveBeenCalledTimes(1)
  })

  it('sends another picture when the square was moved after a failure', async () => {
    const api = photosApi('editor', saving())
    api.saveChanges.mockRejectedValueOnce(new Error('Offline'))
    renderApp(CROP, api)
    await frame()
    await press('Save')
    await screen.findByRole('alert')
    await press('Move left')
    await press('Save')
    await heading('Ivy Larkspur')
    expect(api.startFileUpload).toHaveBeenCalledTimes(2)
  })

  it('says when this browser cannot cut it out', async () => {
    vi.mocked(prepareCrop).mockResolvedValue(undefined)
    const api = photosApi('editor', saving())
    renderApp(CROP, api)
    await frame()
    await press('Save')
    expect((await screen.findByRole('alert')).textContent).toMatch(/^This browser couldn't/)
    expect(api.startFileUpload).not.toHaveBeenCalled()
  })
})

describe('removing it', () => {
  const ask = async () => {
    await press('Remove the main photo')
    return within(await screen.findByRole('dialog', { name: 'Remove the main photo?' }))
  }

  it("is offered only when there's one, which the page shows", async () => {
    renderApp(PAGE, withMainPhoto('editor'))
    expect(await button('Remove the main photo')).toBeDefined()
    expect(screen.getByRole('img', { name: 'Main photo of Ivy Larkspur' })).toBeDefined()
    cleanup()
    renderApp(PAGE, photosApi('editor'))
    await screen.findByRole('list', { name: 'Their photos' })
    expect(screen.queryByRole('button', { name: 'Remove the main photo' })).toBeNull()
  })

  it('asks first, then goes back to the person, whose photos all stay', async () => {
    const api = withMainPhoto('editor')
    renderApp(PAGE, api)
    const dialog = await ask()
    expect(dialog.getByText(/photo it came from stays/)).toBeDefined()
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
    expect(api.saveChanges).not.toHaveBeenCalled()

    fireEvent.click((await ask()).getByRole('button', { name: 'Remove the main photo' }))
    await heading('Ivy Larkspur')
    expect(screen.getByText('The main photo is removed.')).toBeDefined()
    const [change] = api.saveChanges.mock.calls[0]?.[2] ?? []
    expect(change).toMatchObject({ record: { media: [MILL, LETTER, FAIR, HARVEST] } })
    expect(change).not.toHaveProperty('record.mainPhoto')
  })

  it('says when it failed', async () => {
    const busy = new ApiError(403, 'forbidden', 'forbidden')
    renderApp(PAGE, withMainPhoto('editor', { saveChanges: () => Promise.reject(busy) }))
    const dialog = await ask()
    fireEvent.click(dialog.getByRole('button', { name: 'Remove the main photo' }))
    expect((await dialog.findByRole('alert')).textContent).toMatch(/^You can no longer/)
  })

  it('can be done when the photo it came from is gone', async () => {
    const api = withMainPhoto('editor', {
      fetchPerson: () =>
        Promise.resolve({
          id: PARENT_A,
          sex: 'female',
          names: [{ given: 'Ivy', surname: 'Larkspur' }],
          mainPhoto: MAIN,
          version: 2,
        }),
    })
    renderApp(PAGE, api)
    fireEvent.click((await ask()).getByRole('button', { name: 'Remove the main photo' }))
    await waitFor(() => {
      expect(api.saveChanges).toHaveBeenCalledTimes(1)
    })
  })
})
