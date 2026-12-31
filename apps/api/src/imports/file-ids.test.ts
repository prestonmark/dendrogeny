import { recordIdSchema } from '@dendrogeny/domain'
import { describe, expect, it } from 'vitest'
import { fileIds } from './file-ids.ts'

// A merged import reads its file twice, to match it and to apply it (#202). Records with no
// permanent ID get the same made-up one each time, so a decision still names the right person.

const IMPORT = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const take = (importId: string, count: number) => {
  const ids = fileIds(importId)
  return Array.from({ length: count }, () => ids.newId())
}

describe('fileIds', () => {
  it('gives the same record IDs in the same order for one import', () => {
    const ids = take(IMPORT, 50)
    expect(take(IMPORT, 50)).toEqual(ids)
    expect(new Set(ids).size).toBe(50)
    for (const id of ids) expect(recordIdSchema.safeParse(id).success).toBe(true)
  })

  it('gives another import others, even of the same file', () => {
    const first = new Set(take(IMPORT, 50))
    expect(take(OTHER, 50).some((id) => first.has(id))).toBe(false)
  })

  it('remembers which it made', () => {
    const ids = fileIds(IMPORT)
    const made = [ids.newId(), ids.newId()]
    expect([...ids.made]).toEqual(made)
  })
})
