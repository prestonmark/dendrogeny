import { parseDate, type MediaSummary, type TreeGraph } from '@dendrogeny/domain'
import { describe, expect, it } from 'vitest'
import { chooseMedia, EVERYTHING, familyChoices, familyWords, type Look } from './all-photos.ts'

// Sorting, narrowing and searching all of a tree's photos and documents (#242), and naming a
// family by who is in it. Made-up people and files.

const id = (n: number) => `55555555-5555-4555-8555-${String(n).padStart(12, '0')}`
const [ZOE, ROWAN, WREN, NAMELESS] = [id(1), id(2), id(3), id(4)]
const [COUPLE, LONE, PARENTLESS, UNKNOWN] = [id(11), id(12), id(13), id(14)]

const GRAPH: TreeGraph = {
  treeVersion: 1,
  people: [
    { id: ZOE, sex: 'female', name: 'Zoë Larkspur', otherNames: ['Zoë Thistlewood'] },
    { id: ROWAN, sex: 'male', name: 'Rowan Larkspur' },
    { id: WREN, sex: 'unknown', name: 'Wren Larkspur' },
    { id: NAMELESS, sex: 'unknown', name: '' },
  ],
  families: [
    { id: COUPLE, year: 1872, partners: [ZOE, ROWAN], children: [{ personId: WREN }] },
    { id: LONE, partners: [WREN], children: [] },
    { id: PARENTLESS, partners: [], children: [{ personId: ROWAN }] },
    { id: UNKNOWN, partners: [NAMELESS, WREN], children: [] },
  ],
}

const file = (n: number, more: Partial<MediaSummary> = {}): MediaSummary => ({
  id: id(n),
  fileId: id(n + 100),
  format: 'jpeg',
  size: 9,
  ...more,
})
const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}T10:00:00.000Z`

const mill = file(21, {
  title: 'Outside the Mill',
  place: 'Little Fenwick',
  date: parseDate('ABT 1890').date,
  people: [ZOE],
  addedAt: day(1),
})
const fair = file(22, { date: parseDate('1850').date, families: [COUPLE], addedAt: day(2) })
const will = file(23, { format: 'pdf', title: 'Will', sources: [id(31)], addedAt: day(3) })
const spare = file(24, { title: 'Unknown child', addedAt: day(4) })
const ALL = [fair, spare, mill, will]

const chosen = (look: Partial<Look>, all: readonly MediaSummary[] = ALL) =>
  chooseMedia(all, GRAPH, { ...EVERYTHING, ...look })

describe('the order', () => {
  it('starts with the newest added', () => {
    expect(chosen({})).toEqual([spare, will, fair, mill])
  })

  it('puts those added together, as in a copied tree, by date, then title', () => {
    const same = { addedAt: day(1) }
    const [b, a, dated] = [
      file(41, { title: 'B', ...same }),
      file(42, { title: 'A', ...same }),
      file(43, { title: 'C', date: parseDate('1900').date, ...same }),
    ]
    expect(chosen({}, [b, a, dated])).toEqual([dated, a, b])
  })

  it('can be by date taken, oldest first, with those without a date last', () => {
    expect(chosen({ sort: 'taken' })).toEqual([fair, mill, spare, will])
  })
})

describe('narrowing', () => {
  it('can be to photos, or to documents', () => {
    expect(chosen({ show: 'photos' })).toEqual([spare, fair, mill])
    expect(chosen({ show: 'documents' })).toEqual([will])
  })

  it('can be to those linked to no one, no family and no source', () => {
    expect(chosen({ show: 'unlinked' })).toEqual([spare])
  })
})

describe('searching', () => {
  it.each([
    ['its title', 'outside', [mill]],
    ['its place', 'fenwick', [mill]],
    ['someone linked, without their accents', 'zoe', [fair, mill]],
    ['another name of theirs', 'thistlewood', [fair, mill]],
    ['either partner of a family linked', 'rowan', [fair]],
    ['words from several of these, in any order', 'larkspur mill', [mill]],
    ['the start of a word', 'unkn', [spare]],
  ])('finds by %s', (_, text, found) => {
    expect(chosen({ text })).toEqual(found)
  })

  it('finds nothing when a word matches nothing, and everything for spaces', () => {
    expect(chosen({ text: 'mill zebra' })).toEqual([])
    expect(chosen({ text: '  ' })).toHaveLength(4)
  })

  it('goes with narrowing', () => {
    expect(chosen({ text: 'w', show: 'documents' })).toEqual([will])
  })
})

describe('a family in words', () => {
  it.each([
    ['its partners', COUPLE, 'Zoë Larkspur and Rowan Larkspur'],
    ['one partner', LONE, 'Wren Larkspur, partner not recorded'],
    ['its children, when no partner is recorded', PARENTLESS, 'Parents of Rowan Larkspur'],
    ['someone with no name', UNKNOWN, 'someone with no name recorded and Wren Larkspur'],
  ])('is named by %s', (_, familyId, words) => {
    expect(familyWords(GRAPH, familyId)).toBe(words)
  })

  it('is nothing for a family no longer in the tree', () => {
    expect(familyWords(GRAPH, id(99))).toBeUndefined()
  })

  it('can be found by any partner or child, with what tells it from others', () => {
    const choices = familyChoices(GRAPH)
    expect(choices.search('rowan').items.map((each) => each.id)).toEqual([COUPLE, PARENTLESS])
    expect(choices.search('rowan').items[0]).toEqual({
      id: COUPLE,
      label: 'Zoë Larkspur and Rowan Larkspur',
      hint: 'Married 1872, parents of Wren Larkspur',
    })
    expect(choices.search('zebra')).toEqual({ items: [], total: 0 })
  })
})
