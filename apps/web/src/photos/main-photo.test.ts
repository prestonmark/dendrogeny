import type { ChangesResponse, Person } from '@dendrogeny/domain'
import { describe, expect, it, vi } from 'vitest'
import { ApiError, type Api } from '../api.ts'
import { FileMissing } from './add-form.ts'
import { saveMainPhoto } from './main-photo.ts'

// Saving a person's main photo (#240). Made-up people.

const id = (n: number) => `77777777-7777-4777-8777-${String(n).padStart(12, '0')}`
const [HAZEL, MILL] = [id(1), id(2)]
const main = (n: number) => ({ fileId: id(n), size: 30_000, mediaId: MILL })
const hazel = (version: number, mainPhoto?: Person['mainPhoto']): Person => ({
  id: HAZEL,
  sex: 'female',
  names: [{ given: 'Hazel' }],
  media: [MILL],
  ...(mainPhoto && { mainPhoto }),
  version,
})
const conflict = (reason: 'changed' | 'file_missing') =>
  new ApiError(409, 'conflict', 'conflict', [{ type: 'person', id: HAZEL, reason }])

function services(...copies: [Person, ...Person[]]) {
  const fetchPerson = vi.fn<Api['fetchPerson']>()
  for (const copy of copies) fetchPerson.mockResolvedValueOnce(copy)
  const saved: ChangesResponse = { treeVersion: 2, records: [] }
  return { fetchPerson, saveChanges: vi.fn<Api['saveChanges']>(() => Promise.resolve(saved)) }
}
const save = (api: ReturnType<typeof services>, mainPhoto: Person['mainPhoto']) =>
  saveMainPhoto(api, 'token', 'tree', HAZEL, mainPhoto)
const sent = (api: ReturnType<typeof services>) =>
  api.saveChanges.mock.calls.map(([, , changes]) => changes)

describe('saveMainPhoto', () => {
  it('adds it to the rest of the person, in place of any they had', async () => {
    const api = services(hazel(3, main(10)))
    await save(api, main(11))
    const record: Partial<Person> = hazel(3, main(11))
    delete record.version
    expect(sent(api)).toEqual([[{ action: 'update', type: 'person', version: 3, record }]])
  })

  it('takes it off, leaving their photos', async () => {
    const api = services(hazel(3, main(10)))
    await save(api, undefined)
    expect(sent(api)[0]?.[0]).toMatchObject({ record: { media: [MILL] } })
    expect(sent(api)[0]?.[0]).not.toHaveProperty('record.mainPhoto')
  })

  it('saves nothing when that is how they are already, as after an answer was lost', async () => {
    const added = services(hazel(4, main(11)))
    await save(added, main(11))
    const removed = services(hazel(4))
    await save(removed, undefined)
    expect([...sent(added), ...sent(removed)]).toEqual([])
  })

  it('tries again with their latest version when someone else changed them meanwhile', async () => {
    const api = services(hazel(3), hazel(4))
    api.saveChanges.mockRejectedValueOnce(conflict('changed'))
    await save(api, main(11))
    expect(sent(api).map(([change]) => change)).toMatchObject([{ version: 3 }, { version: 4 }])
  })

  it('stops after three tries', async () => {
    const api = services(hazel(3), hazel(4), hazel(5), hazel(6))
    api.saveChanges.mockRejectedValue(conflict('changed'))
    await expect(save(api, main(11))).rejects.toMatchObject({ code: 'conflict' })
    expect(api.saveChanges).toHaveBeenCalledTimes(3)
  })

  it('says when its file is no longer kept, so that it is sent again', async () => {
    const api = services(hazel(3))
    api.saveChanges.mockRejectedValueOnce(conflict('file_missing'))
    await expect(save(api, main(11))).rejects.toThrow(FileMissing)
  })
})
