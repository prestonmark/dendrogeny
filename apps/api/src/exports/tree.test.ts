import { randomUUID } from 'node:crypto'
import type { Family, Media, Person, Source } from '@dendrogeny/domain'
import { describe, expect, it } from 'vitest'
import { treeToWrite } from './tree.ts'

// Made-up records (CLAUDE.md).
const person = (gedcomId?: string): Person => ({
  id: randomUUID(),
  ...(gedcomId === undefined ? {} : { gedcomId }),
  sex: 'unknown',
  names: [],
  version: 1,
})

describe('treeToWrite', () => {
  it('orders records by GEDCOM ID, numbers as numbers, so a file keeps its order', () => {
    const people = ['I10', 'I2', 'I1', 'I100'].map(person)
    const written = treeToWrite({ people, families: [], sources: [], rawRecords: [], media: [] })
    expect(written.people.map((record) => record.gedcomId)).toEqual(['I1', 'I2', 'I10', 'I100'])
  })

  it('puts records made in the app last, in a fixed order', () => {
    const made = [person(), person()]
    const people = [made[0], person('I1'), made[1]].filter((p): p is Person => p !== undefined)
    const once = treeToWrite({ people, families: [], sources: [], rawRecords: [], media: [] })
    const again = treeToWrite({
      people: [...people].reverse(),
      families: [],
      sources: [],
      rawRecords: [],
      media: [],
    })
    expect(once.people[0]?.gedcomId).toBe('I1')
    expect(once.people.map((p) => p.id)).toEqual(again.people.map((p) => p.id))
  })

  it('breaks ties between GEDCOM IDs that are the same number by record ID', () => {
    const people = [person('I1'), person('I01'), person('I001')]
    const once = treeToWrite({ people, families: [], sources: [], rawRecords: [], media: [] })
    const again = treeToWrite({
      people: [...people].reverse(),
      families: [],
      sources: [],
      rawRecords: [],
      media: [],
    })
    expect(once.people.map((p) => p.id)).toEqual(again.people.map((p) => p.id))
  })

  it('orders a 10,000-person tree, whatever order the records are read in', () => {
    const inOrder = Array.from({ length: 10_000 }, (_, index) => person(`I${String(index + 1)}`))
    // Record IDs are random, so ordering by them shuffles the GEDCOM IDs.
    const shuffled = [...inOrder].sort((a, b) => (a.id < b.id ? -1 : 1))
    const written = treeToWrite({
      people: shuffled,
      families: [],
      sources: [],
      rawRecords: [],
      media: [],
    })
    expect(written.people.map((p) => p.gedcomId)).toEqual(inOrder.map((p) => p.gedcomId))
  })

  it('orders families and sources the same way, and keeps records kept raw in file order', () => {
    const family = (gedcomId: string): Family => ({
      id: randomUUID(),
      gedcomId,
      partners: [],
      children: [],
      version: 1,
    })
    const source = (gedcomId: string): Source => ({
      id: randomUUID(),
      gedcomId,
      title: gedcomId,
      version: 1,
    })
    const raw = [
      { tag: 'SUBM', xref: '@U1@', children: [] },
      { tag: 'REPO', xref: '@R1@', children: [] },
    ]
    const written = treeToWrite({
      people: [],
      families: [family('F11'), family('F3')],
      sources: [source('S2'), source('S1')],
      rawRecords: raw,
      media: [],
    })
    expect(written.families.map((f) => f.gedcomId)).toEqual(['F3', 'F11'])
    expect(written.sources.map((s) => s.gedcomId)).toEqual(['S1', 'S2'])
    expect(written.otherRecords).toEqual(raw)
  })

  it('puts photos and documents in a fixed order, whatever order they are read in (#244)', () => {
    const photo = (): Media => ({
      id: randomUUID(),
      fileId: randomUUID(),
      format: 'jpeg',
      size: 9,
      width: 3,
      height: 2,
      version: 1,
    })
    const media = [photo(), photo(), photo(), photo()]
    const empty = { people: [], families: [], sources: [], rawRecords: [] }
    const once = treeToWrite({ ...empty, media })
    expect(once.media).toHaveLength(4)
    expect(treeToWrite({ ...empty, media: [...media].reverse() })).toEqual(once)
  })
})
