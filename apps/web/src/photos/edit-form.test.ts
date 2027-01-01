import { parseDate, type Media, type Person } from '@dendrogeny/domain'
import { describe, expect, it, vi } from 'vitest'
import { ApiError, type Api } from '../api.ts'
import { TOKEN, TREE } from '../testing/fake-api.ts'
import { TooManyPhotos, type MediaContent } from './add-form.ts'
import { detailsOf, downloadName, editedMedia, saveEdits } from './edit-form.ts'

// Editing what is said of a photo or document, and who it's linked to (#239). Made-up records.

const id = (n: number) => `55555555-5555-4555-8555-${String(n).padStart(12, '0')}`
const [PHOTO, FILE, HAZEL, ROWAN, WILLOW] = [id(1), id(2), id(3), id(4), id(5)]

const RECORD: Media = {
  id: PHOTO,
  fileId: FILE,
  format: 'jpeg',
  size: 9,
  width: 30,
  height: 20,
  title: 'The mill',
  date: parseDate('ABT 1890').date,
  place: { name: 'Little Fenwick' },
  notes: ['By the wheel.', 'Found in a drawer.'],
  version: 3,
}
/** As edited: without its version. */
const CONTENT: MediaContent = { ...RECORD }
delete (CONTENT as Partial<Media>).version

describe('the form for a photo already in the tree', () => {
  it('starts with what the record says, with its notes together', () => {
    expect(detailsOf(RECORD, [HAZEL, ROWAN])).toEqual({
      title: 'The mill',
      date: 'about 1890',
      place: 'Little Fenwick',
      note: 'By the wheel.\n\nFound in a drawer.',
      others: [HAZEL, ROWAN],
    })
  })

  it('gives back the same record when nothing is changed, its separate notes too', () => {
    expect(editedMedia(detailsOf(RECORD, []), RECORD)).toEqual({ record: CONTENT })
  })

  it('changes what was typed, leaves out what was emptied, and never the file', () => {
    const form = { title: ' Mill ', date: '', place: '', note: 'By the wheel.', others: [] }
    expect(editedMedia(form, RECORD)).toEqual({
      record: {
        id: PHOTO,
        fileId: FILE,
        format: 'jpeg',
        size: 9,
        width: 30,
        height: 20,
        title: 'Mill',
        notes: ['By the wheel.'],
      },
    })
  })

  it('is refused by field when it cannot be right', () => {
    const form = { ...detailsOf(RECORD, []), date: '30 February 1890' }
    expect(editedMedia(form, RECORD)).toEqual({
      errors: { date: "There's no such date. Check the day and month." },
    })
  })
})

describe('the name a download is given', () => {
  it('is its title, without what a file name cannot have, and its format', () => {
    expect(downloadName(RECORD)).toBe('The mill.jpg')
    expect(downloadName({ format: 'pdf', title: ' A/B: "C"? ' })).toBe('A B C.pdf')
    expect(downloadName({ format: 'png', title: '../..' })).toBe('photo.png')
    expect(downloadName({ format: 'webp' })).toBe('photo.webp')
    expect(downloadName({ format: 'pdf' })).toBe('document.pdf')
    expect(downloadName({ format: 'jpeg', title: 'x'.repeat(400) }).length).toBeLessThan(130)
  })
})

describe('saving what was edited', () => {
  const person = (personId: string, version: number, media?: string[]): Person => ({
    id: personId,
    sex: 'unknown',
    names: [],
    ...(media && { media }),
    version,
  })
  const saved = { treeVersion: 5, records: [] }
  const conflict = (type: 'media' | 'person', recordId: string) =>
    new ApiError(409, 'conflict', 'conflict', [{ type, id: recordId, reason: 'changed' }])

  function services(...people: Person[]) {
    return {
      fetchPerson: vi.fn<Api['fetchPerson']>((_token, _tree, personId) => {
        const found = people.find((each) => each.id === personId)
        return found ? Promise.resolve(found) : Promise.reject(new ApiError(404, 'gone'))
      }),
      saveChanges: vi.fn<Api['saveChanges']>(() => Promise.resolve(saved)),
    }
  }
  const edit = { base: RECORD, record: { ...CONTENT, title: 'Mill' }, link: [], unlink: [] }

  it('sends only what changed: the details, and who was linked or unlinked', async () => {
    const api = services(person(HAZEL, 1, [id(9)]), person(ROWAN, 2, [PHOTO, id(9)]))
    await saveEdits(api, TOKEN, TREE, { ...edit, link: [HAZEL], unlink: [ROWAN] })
    expect(api.saveChanges.mock.calls[0]?.[2]).toEqual([
      { action: 'update', type: 'media', version: 3, record: edit.record },
      {
        action: 'update',
        type: 'person',
        version: 1,
        record: { id: HAZEL, sex: 'unknown', names: [], media: [id(9), PHOTO] },
      },
      {
        action: 'update',
        type: 'person',
        version: 2,
        record: { id: ROWAN, sex: 'unknown', names: [], media: [id(9)] },
      },
    ])
  })

  it('leaves the details alone when only links changed', async () => {
    const api = services(person(HAZEL, 1))
    await saveEdits(api, TOKEN, TREE, { ...edit, record: CONTENT, link: [HAZEL] })
    expect(api.saveChanges.mock.calls[0]?.[2].map(({ type }) => type)).toEqual(['person'])
  })

  it('saves nothing when nothing changed', async () => {
    const api = services()
    await saveEdits(api, TOKEN, TREE, { ...edit, record: CONTENT })
    expect(api.saveChanges).not.toHaveBeenCalled()
  })

  it('skips a link already made or gone, and someone deleted meanwhile who was unlinked', async () => {
    const api = services(person(HAZEL, 1, [PHOTO]), person(ROWAN, 1))
    await saveEdits(api, TOKEN, TREE, { ...edit, link: [HAZEL], unlink: [ROWAN, WILLOW] })
    expect(api.saveChanges.mock.calls[0]?.[2]).toHaveLength(1)
  })

  it('tries again when someone else changed a person, but not when they changed the photo', async () => {
    const api = services(person(HAZEL, 1))
    api.saveChanges.mockRejectedValueOnce(conflict('person', HAZEL))
    await saveEdits(api, TOKEN, TREE, { ...edit, link: [HAZEL] })
    expect(api.saveChanges).toHaveBeenCalledTimes(2)

    api.saveChanges.mockClear()
    api.saveChanges.mockRejectedValue(conflict('media', PHOTO))
    await expect(saveEdits(api, TOKEN, TREE, edit)).rejects.toMatchObject({ code: 'conflict' })
    expect(api.saveChanges).toHaveBeenCalledTimes(1)
  })

  it('stops when someone to link already has 500', async () => {
    const api = services(
      person(
        HAZEL,
        1,
        Array.from({ length: 500 }, (_, n) => id(n + 100)),
      ),
    )
    await expect(saveEdits(api, TOKEN, TREE, { ...edit, link: [HAZEL] })).rejects.toThrow(
      TooManyPhotos,
    )
  })
})
