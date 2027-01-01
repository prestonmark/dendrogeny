import { parseTypedDate, type Conflict } from '@dendrogeny/domain'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api.ts'
import { CHILD, PARENT_A, PARENT_B, TREE } from '../testing/fake-api.ts'
import { ENTRY, FAIR, LETTER, linkedApi, MILL, photosApi, RECORDS } from '../testing/photos.ts'
import { renderApp, stubBrowser } from '../testing/render-app.tsx'

// Editing a photo's details and who's in it (#239), in the whole app. Made-up people and files.

const PHOTO_PAGE = `/trees/${TREE}/media/${MILL}?person=${PARENT_A}`
const EDIT_PAGE = `/trees/${TREE}/media/${MILL}/edit?person=${PARENT_A}`
const field = (name: string) => screen.findByRole<HTMLInputElement>('textbox', { name })
const type = async (name: string, value: string) => {
  fireEvent.change(await field(name), { target: { value } })
}
const press = (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }))
}
const conflict = (reason: Conflict['reason']) =>
  new ApiError(409, 'changed', 'conflict', [{ type: 'media', id: MILL, reason }])

beforeEach(() => {
  stubBrowser()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('editing a photo', () => {
  it('starts with its details, saves what changed and goes back to it', async () => {
    const api = photosApi('editor')
    const { history } = renderApp(EDIT_PAGE, api)
    expect((await field('Title')).value).toBe('Outside the mill')
    expect((await field('Date')).value).toBe('about 1890')
    expect((await field('Place')).value).toBe('Little Fenwick')
    expect((await field('Note')).value).toBe('By the wheel.')
    await type('Date', '1891')
    press('Save')
    await screen.findByText('Your changes are saved.')
    expect(history.location.href).toBe(PHOTO_PAGE)
    expect(api.saveChanges.mock.calls[0]?.[2]).toEqual([
      {
        action: 'update',
        type: 'media',
        version: 3,
        record: expect.objectContaining({
          title: 'Outside the mill',
          date: parseTypedDate('1891').date,
        }) as unknown,
      },
    ])
  })

  it("changes who's in it", async () => {
    const api = photosApi('editor')
    renderApp(EDIT_PAGE, api)
    fireEvent.click(await screen.findByRole('button', { name: 'Unlink Rowan Larkspur' }))
    const input = screen.getByRole('combobox', { name: 'Who else is in it?' })
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: 'Wren' } })
    fireEvent.click(await screen.findByRole('option', { name: /Wren/ }))
    press('Save')
    await screen.findByText('Your changes are saved.')
    const changes = api.saveChanges.mock.calls[0]?.[2] ?? []
    expect(
      changes.map((change) =>
        change.action === 'update' && change.type === 'person'
          ? [change.record.id, change.record.media]
          : change.type,
      ),
    ).toEqual([
      [CHILD, [MILL]],
      [PARENT_B, []],
    ])
  })

  it('can unlink everyone, as it still shows with all the photos (#242)', async () => {
    const api = photosApi('editor')
    renderApp(EDIT_PAGE, api)
    fireEvent.click(await screen.findByRole('button', { name: 'Unlink Rowan Larkspur' }))
    press('Unlink Ivy Larkspur')
    press('Save')
    await screen.findByText('Your changes are saved.')
    expect(api.saveChanges.mock.calls[0]?.[2]).toHaveLength(2)
  })

  it('shows the family or source it is linked to, to unlink or change (#242)', async () => {
    const api = linkedApi('editor')
    renderApp(`/trees/${TREE}/media/${FAIR}/edit?from=all`, api)
    fireEvent.click(
      await screen.findByRole('button', { name: 'Unlink Ivy Larkspur and Rowan Larkspur' }),
    )
    const input = await screen.findByRole('combobox', { name: 'Link a source' })
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: 'mill' } })
    fireEvent.click(await screen.findByRole('option', { name: /^Mill register/ }))
    press('Save')
    await screen.findByText('Your changes are saved.')
    expect(screen.getByRole('link', { name: 'Back to all photos and documents' })).toBeDefined()
    expect(
      (api.saveChanges.mock.calls[0]?.[2] ?? []).map((change) =>
        change.action === 'update' && change.type !== 'media'
          ? [change.type, change.record.media]
          : change,
      ),
    ).toEqual([
      ['source', [LETTER, FAIR]],
      ['family', []],
    ])
  })

  it('stops at an impossible date', async () => {
    const api = photosApi('editor')
    renderApp(EDIT_PAGE, api)
    await type('Date', '30 February 1890')
    press('Save')
    expect(document.activeElement).toBe(await field('Date'))
    expect((await field('Date')).getAttribute('aria-invalid')).toBe('true')
    expect(api.saveChanges).not.toHaveBeenCalled()
  })

  it("shows someone else's version on a conflict, and saving again replaces it", async () => {
    const api = photosApi('editor')
    renderApp(EDIT_PAGE, api)
    await type('Title', 'My title')
    api.saveChanges.mockRejectedValueOnce(conflict('changed'))
    const mill = RECORDS[MILL]
    if (!mill) throw new Error('No photo')
    api.fetchMediaRecord.mockResolvedValue({ ...mill, title: 'Their title', version: 4 })
    press('Save')
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Someone else changed this photo while you were editing. Your changes are still in the form. Check the latest version below, then save again to replace it.',
    )
    expect(screen.getByRole('region', { name: 'The latest version' }).textContent).toContain(
      'Their title',
    )
    expect((await field('Title')).value).toBe('My title')
    press('Save')
    await screen.findByText('Your changes are saved.')
    expect(api.saveChanges.mock.calls[1]?.[2][0]).toMatchObject({
      version: 4,
      record: { title: 'My title' },
    })
  })

  it('says when someone else deleted it', async () => {
    const api = photosApi('editor')
    renderApp(EDIT_PAGE, api)
    await type('Title', 'My title')
    api.saveChanges.mockRejectedValueOnce(conflict('deleted'))
    api.fetchMediaRecord.mockRejectedValue(new ApiError(404, 'gone'))
    press('Save')
    expect((await screen.findByRole('alert')).textContent).toMatch(/^Someone else deleted this/)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(true)
  })

  it('says when the role was taken away', async () => {
    const api = photosApi('editor', { saveChanges: () => Promise.reject(new ApiError(403, 'no')) })
    renderApp(EDIT_PAGE, api)
    await type('Title', 'My title')
    press('Save')
    expect((await screen.findByRole('alert')).textContent).toMatch(/can no longer/)
  })
})

describe('opening the page', () => {
  it('tells a viewer who can edit, without the form', async () => {
    renderApp(EDIT_PAGE, photosApi())
    expect(
      await screen.findByText(
        'Only editors and owners can edit photos and documents in this tree.',
      ),
    ).toBeDefined()
    expect(screen.queryByRole('textbox', { name: 'Title' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Back to the photo' }).getAttribute('href')).toBe(
      PHOTO_PAGE,
    )
  })

  it('says when nothing has this address', async () => {
    renderApp(`/trees/${TREE}/media/${ENTRY}/edit`, photosApi('editor'))
    await waitFor(() => {
      expect(
        screen.getByRole('heading', { level: 1, name: 'Photo or document not found' }),
      ).toBeDefined()
    })
  })
})
