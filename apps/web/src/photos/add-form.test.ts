import {
  mediaContentSchema,
  parseDate,
  parseTypedDate,
  type CheckedFileDetails,
  type Family,
  type Person,
  type Source,
} from '@dendrogeny/domain'
import { describe, expect, it, vi } from 'vitest'
import { ApiError, type Api } from '../api.ts'
import { TOKEN, TREE } from '../testing/fake-api.ts'
import { blankDetails, mediaFrom, savePhoto, todayText, type PhotoDetailsForm } from './add-form.ts'
import type { PreparedFile } from './prepare.ts'

// What's typed about a photo or document, and saving it with its links (#238).

const id = (n: number) => `55555555-5555-4555-8555-${String(n).padStart(12, '0')}`
const [PHOTO_ID, FILE_ID, HAZEL, ROWAN] = [id(1), id(2), id(3), id(4)]
const FILE: CheckedFileDetails = { fileId: FILE_ID, format: 'jpeg', size: 9 }
const PHOTO: PreparedFile = {
  ok: true,
  format: 'jpeg',
  width: 30,
  height: 20,
  date: parseDate('5 JUN 1987').date,
  versions: { original: new Blob(['123456789']) },
}
const PDF: PreparedFile = { ok: true, format: 'pdf', versions: { original: new Blob(['%PDF']) } }

const typed = (details: Partial<PhotoDetailsForm> = {}): PhotoDetailsForm => ({
  title: '',
  date: '',
  place: '',
  note: '',
  others: [],
  families: [],
  sources: [],
  ...details,
})

/** The people to link, as saving takes them. */
const people = (...ids: string[]) => ids.map((id) => ({ type: 'person', id }) as const)

function recordOf(form: PhotoDetailsForm, prepared: PreparedFile = PHOTO) {
  const result = mediaFrom(form, prepared, PHOTO_ID)
  if ('errors' in result) throw new Error('Not saved')
  return result.record({ ...FILE, format: prepared.format })
}

describe('what is typed about a photo', () => {
  it('starts with the date it was taken', () => {
    expect(blankDetails(PHOTO)).toEqual(typed({ date: '5 June 1987' }))
    expect(blankDetails(PDF)).toEqual(typed())
  })

  it('becomes a record that says all of it', () => {
    const form = typed({
      title: ' The mill ',
      date: 'June 1987',
      place: 'Little Fenwick ',
      note: 'By the\nwater wheel.\n',
    })
    const record = recordOf(form)
    expect(record).toEqual({
      id: PHOTO_ID,
      ...FILE,
      width: 30,
      height: 20,
      title: 'The mill',
      date: parseTypedDate('June 1987').date,
      place: { name: 'Little Fenwick' },
      notes: ['By the\nwater wheel.'],
    })
    expect(mediaContentSchema.safeParse(record).success).toBe(true)
  })

  it('leaves out what is empty, and a PDF has no width or height', () => {
    expect(recordOf(typed({ title: '  ', note: '\n' }), PDF)).toEqual({
      id: PHOTO_ID,
      ...FILE,
      format: 'pdf',
    })
  })

  it('is refused by field when it cannot be right', () => {
    const errors = (form: PhotoDetailsForm) => {
      const result = mediaFrom(form, PHOTO, PHOTO_ID)
      return 'errors' in result ? result.errors : {}
    }
    expect(errors(typed({ date: '30 February 1987' }))).toEqual({
      date: "There's no such date. Check the day and month.",
    })
    expect(Object.keys(errors(typed({ title: 'x'.repeat(100_000) })))).toEqual(['title'])
    expect(Object.keys(errors(typed({ place: 'x'.repeat(100_000) })))).toEqual(['place'])
    expect(Object.keys(errors(typed({ note: 'x'.repeat(1_000_000) })))).toEqual(['note'])
  })
})

it("writes today as a date's field does", () => {
  expect(todayText(new Date(2026, 11, 31, 23, 30))).toBe('31 December 2026')
})

describe('saving a photo with its links', () => {
  const person = (personId: string, version: number, more: Partial<Person> = {}): Person => ({
    id: personId,
    sex: 'female',
    names: [{ given: 'Hazel' }],
    version,
    ...more,
  })
  const record = { id: PHOTO_ID, ...FILE, width: 30, height: 20 }
  const conflict = () => new ApiError(409, 'conflict', 'conflict')
  const saved = { treeVersion: 5, records: [] }

  const family: Family = { id: id(5), partners: [HAZEL], children: [], media: [id(9)], version: 6 }
  const source: Source = { id: id(6), title: 'Mill register', version: 7 }

  function api(...people: Person[]) {
    return {
      fetchFamily: vi.fn<Api['fetchFamily']>(() => Promise.resolve(family)),
      fetchSource: vi.fn<Api['fetchSource']>(() => Promise.resolve(source)),
      fetchPerson: vi.fn<Api['fetchPerson']>((_token, _tree, personId) => {
        const found = people.find((candidate) => candidate.id === personId)
        return found ? Promise.resolve(found) : Promise.reject(new ApiError(404, 'gone'))
      }),
      saveChanges: vi.fn<Api['saveChanges']>(() => Promise.resolve(saved)),
    }
  }

  it('makes one change of it: the photo, then each person with it last', async () => {
    const hazel = person(HAZEL, 3, { media: [id(9)], notes: ['Kept the records.'] })
    const services = api(hazel, person(ROWAN, 1))
    await savePhoto(services, TOKEN, TREE, record, people(HAZEL, ROWAN))
    const { version, ...content } = hazel
    expect(services.saveChanges.mock.calls).toEqual([
      [
        TOKEN,
        TREE,
        [
          { action: 'create', type: 'media', record },
          {
            action: 'update',
            type: 'person',
            version,
            record: { ...content, media: [id(9), PHOTO_ID] },
          },
          {
            action: 'update',
            type: 'person',
            version: 1,
            record: expect.objectContaining({ id: ROWAN, media: [PHOTO_ID] }) as unknown,
          },
        ],
      ],
    ])
  })

  it('links families and sources in the same change (#242)', async () => {
    const services = api(person(HAZEL, 3))
    await savePhoto(services, TOKEN, TREE, record, [
      ...people(HAZEL),
      { type: 'family', id: family.id },
      { type: 'source', id: source.id },
    ])
    const changes = services.saveChanges.mock.calls[0]?.[2] ?? []
    expect(changes.map(({ type }) => type)).toEqual(['media', 'person', 'family', 'source'])
    expect(changes[2]).toEqual({
      action: 'update',
      type: 'family',
      version: 6,
      record: { id: family.id, partners: [HAZEL], children: [], media: [id(9), PHOTO_ID] },
    })
    expect(changes[3]).toEqual({
      action: 'update',
      type: 'source',
      version: 7,
      record: { id: source.id, title: 'Mill register', media: [PHOTO_ID] },
    })
  })

  it('saves one linked to nothing, and knows it when an answer was lost (#242)', async () => {
    const services = api()
    await savePhoto(services, TOKEN, TREE, record, [])
    expect(services.saveChanges.mock.calls[0]?.[2]).toEqual([
      { action: 'create', type: 'media', record },
    ])
    services.saveChanges.mockClear()
    // Its ID is its own, so one that exists already is the one an earlier try saved.
    services.saveChanges.mockRejectedValue(
      new ApiError(409, 'conflict', 'conflict', [
        { type: 'media', id: PHOTO_ID, reason: 'exists' },
      ]),
    )
    await savePhoto(services, TOKEN, TREE, record, [])
    expect(services.saveChanges).toHaveBeenCalledTimes(1)
  })

  it('tries again with the latest version when someone else changed a person meanwhile', async () => {
    const services = api()
    services.fetchPerson
      .mockResolvedValueOnce(person(HAZEL, 3))
      .mockResolvedValueOnce(person(HAZEL, 4, { notes: ['Added by someone else.'] }))
    services.saveChanges.mockRejectedValueOnce(conflict())
    await savePhoto(services, TOKEN, TREE, record, people(HAZEL))
    expect(services.saveChanges.mock.calls[1]?.[2][1]).toMatchObject({
      version: 4,
      record: { notes: ['Added by someone else.'], media: [PHOTO_ID] },
    })
  })

  it('gives up after a few conflicts, and at once on any other failure', async () => {
    const services = api(person(HAZEL, 3))
    services.saveChanges.mockImplementation(() => Promise.reject(conflict()))
    await expect(savePhoto(services, TOKEN, TREE, record, people(HAZEL))).rejects.toMatchObject({
      code: 'conflict',
    })
    expect(services.saveChanges).toHaveBeenCalledTimes(3)

    services.saveChanges.mockClear()
    services.saveChanges.mockImplementation(() => Promise.reject(new ApiError(403, 'no')))
    await expect(savePhoto(services, TOKEN, TREE, record, people(HAZEL))).rejects.toMatchObject({
      status: 403,
    })
    expect(services.saveChanges).toHaveBeenCalledTimes(1)
  })

  it('treats a lost answer as saved when the photo is there on trying again', async () => {
    const services = api()
    services.fetchPerson
      .mockResolvedValueOnce(person(HAZEL, 3))
      .mockResolvedValueOnce(person(HAZEL, 4, { media: [PHOTO_ID] }))
    services.saveChanges.mockRejectedValueOnce(conflict())
    await savePhoto(services, TOKEN, TREE, record, people(HAZEL))
    expect(services.saveChanges).toHaveBeenCalledTimes(1)
  })
})
