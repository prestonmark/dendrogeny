import { describe, expect, it } from 'vitest'
import { seeded } from './generated-families.test-data.ts'
import { SEARCH_LIMIT, indexPeople } from './search.ts'
import type { LifeEvent, TreeGraph, TreeGraphFamily, TreeGraphPerson } from './tree-graph.ts'

// Finding people by name, and by a year they lived around (#87). Made-up people only.

let lastId = 0
const nextId = () => {
  lastId += 1
  return `88888888-8888-4888-8888-${String(lastId).padStart(12, '0')}`
}

type Life = Pick<LifeEvent, 'year' | 'qualifier' | 'endYear'> | undefined

function someone(
  name: string,
  { otherNames, born, died }: { otherNames?: string[]; born?: Life; died?: Life } = {},
): TreeGraphPerson {
  return {
    id: nextId(),
    sex: 'unknown',
    name,
    ...(otherNames && { otherNames }),
    ...(born && { birth: { type: 'birth', ...born } }),
    ...(died && { death: { type: 'death', ...died } }),
  }
}

const graphOf = (people: TreeGraphPerson[], families: TreeGraphFamily[] = []): TreeGraph => ({
  treeVersion: 1,
  people,
  families,
})

/** The names found, best first. */
function names(graph: TreeGraph, query: string): string[] {
  const byId = new Map(graph.people.map((person) => [person.id, person.name]))
  return indexPeople(graph)
    .search(query)
    .people.map((result) => byId.get(result.personId) ?? '?')
}

describe('search by name', () => {
  const graph = graphOf([
    someone('Zoë de Larkspur', { born: { year: 1790 } }),
    someone('Søren Ålund', { born: { year: 1801 } }),
    someone('Łucja Strauß', { born: { year: 1802 } }),
    someone('Æthelred Underhill', { born: { year: 1803 } }),
    someone('Hazel Brightwater', { otherNames: ['Hazel Quince', 'Haze'], born: { year: 1850 } }),
    someone('Rowan Smith-Jones', { born: { year: 1851 } }),
    someone("Kit O'Brien", { born: { year: 1852 } }),
  ])

  it('ignores accents and letter case', () => {
    expect(names(graph, 'zoe')).toEqual(['Zoë de Larkspur'])
    expect(names(graph, 'ZOË LARKSPUR')).toEqual(['Zoë de Larkspur'])
    expect(names(graph, 'soren alund')).toEqual(['Søren Ålund'])
    expect(names(graph, 'lucja strauss')).toEqual(['Łucja Strauß'])
    expect(names(graph, 'aethelred')).toEqual(['Æthelred Underhill'])
  })

  it('matches other names, such as a married name or nickname', () => {
    expect(names(graph, 'quince')).toEqual(['Hazel Brightwater'])
    expect(names(graph, 'haze')).toEqual(['Hazel Brightwater'])
  })

  it('matches words in any order', () => {
    expect(names(graph, 'brightwater hazel')).toEqual(['Hazel Brightwater'])
    expect(names(graph, 'larkspur zoe')).toEqual(['Zoë de Larkspur'])
  })

  it('matches the start of any word, but not the middle', () => {
    expect(names(graph, 'bright')).toEqual(['Hazel Brightwater'])
    expect(names(graph, 'haz bri')).toEqual(['Hazel Brightwater'])
    expect(names(graph, 'water')).toEqual([])
  })

  it('treats hyphens as spaces and ignores apostrophes', () => {
    expect(names(graph, 'jones')).toEqual(['Rowan Smith-Jones'])
    expect(names(graph, 'smith-jones')).toEqual(['Rowan Smith-Jones'])
    expect(names(graph, 'obrien')).toEqual(["Kit O'Brien"])
    expect(names(graph, 'O’Brien')).toEqual(["Kit O'Brien"])
  })

  it('needs every word to match', () => {
    expect(names(graph, 'hazel smith')).toEqual([])
  })

  it('finds no one for an empty query', () => {
    expect(indexPeople(graph).search('  ')).toEqual({ people: [], total: 0 })
  })
})

describe('search with a year', () => {
  // Each date gives a range of years: an exact one its year, "about" five years either side,
  // "before" up to ten years earlier, "after" up to ten later, and "between" its two years.
  // With no death, someone may have lived 100 years past their birth, and with no birth,
  // 100 years before their death. A year matches when it falls in someone's life, give or
  // take two years.
  const graph = graphOf([
    someone('Ann Exact', { born: { year: 1850 }, died: { year: 1900 } }),
    someone('Ann Born', { born: { year: 1850 } }),
    someone('Ann Died', { died: { year: 1900 } }),
    someone('Ann About', { born: { year: 1850, qualifier: 'about' }, died: { year: 1900 } }),
    someone('Ann Before', { born: { year: 1850, qualifier: 'before' }, died: { year: 1900 } }),
    someone('Ann After', { born: { year: 1850 }, died: { year: 1900, qualifier: 'after' } }),
    someone('Ann Between', {
      born: { year: 1850, qualifier: 'between', endYear: 1855 },
      died: { year: 1900 },
    }),
    someone('Ann Undated'),
  ])
  const found = (query: string) => names(graph, query).sort()

  it('finds someone born, dying or alive around then, with exact dates', () => {
    expect(found('ann exact 1850')).toEqual(['Ann Exact'])
    expect(found('ann exact 1875')).toEqual(['Ann Exact'])
    expect(found('ann exact 1848')).toEqual(['Ann Exact'])
    expect(found('ann exact 1902')).toEqual(['Ann Exact'])
    expect(found('ann exact 1846')).toEqual([])
    expect(found('ann exact 1905')).toEqual([])
  })

  it('allows for a long life when only the birth or death is known', () => {
    expect(found('ann born 1940')).toEqual(['Ann Born'])
    expect(found('ann born 1960')).toEqual([])
    expect(found('ann born 1845')).toEqual([])
    expect(found('ann died 1810')).toEqual(['Ann Died'])
    expect(found('ann died 1790')).toEqual([])
  })

  it('allows for about, before, after and between dates', () => {
    expect(found('ann about 1844')).toEqual(['Ann About'])
    expect(found('ann about 1840')).toEqual([])
    expect(found('ann before 1840')).toEqual(['Ann Before'])
    expect(found('ann before 1835')).toEqual([])
    expect(found('ann after 1911')).toEqual(['Ann After'])
    expect(found('ann after 1915')).toEqual([])
    expect(found('ann between 1849')).toEqual(['Ann Between'])
    expect(found('ann between 1846')).toEqual([])
  })

  it('leaves out people with no dates, whom a year says nothing about', () => {
    expect(found('ann undated')).toEqual(['Ann Undated'])
    expect(found('ann undated 1850')).toEqual([])
  })

  it('narrows a name to the people of that time', () => {
    expect(found('ann 1799')).toEqual(['Ann Died'])
  })

  it('finds everyone of that time from a year alone', () => {
    expect(found('1800')).toEqual(['Ann Died'])
  })
})

describe('ranking', () => {
  it('puts whole-word matches first, then partial ones, each by birth year, then name', () => {
    const graph = graphOf([
      someone('Annabel Quill', { born: { year: 1801 } }),
      someone('Ann Quill', { born: { year: 1820 } }),
      someone('Anna Quill', { born: { year: 1799 } }),
      someone('Ann Fernsby', { born: { year: 1810 } }),
      someone('Ann Zeal'),
      someone('Ann Nodate'),
      someone('Anne Nodate'),
    ])
    expect(names(graph, 'ann')).toEqual([
      'Ann Fernsby',
      'Ann Quill',
      'Ann Nodate',
      'Ann Zeal',
      'Anna Quill',
      'Annabel Quill',
      'Anne Nodate',
    ])
  })

  it('needs every word whole to count as a whole-word match', () => {
    const graph = graphOf([
      someone('Ann Quillfeather', { born: { year: 1700 } }),
      someone('Ann Quill', { born: { year: 1800 } }),
    ])
    const results = indexPeople(graph).search('ann quill').people
    expect(results.map((result) => result.wholeWords)).toEqual([true, false])
    expect(names(graph, 'ann quill')).toEqual(['Ann Quill', 'Ann Quillfeather'])
  })

  it(`gives at most ${String(SEARCH_LIMIT)} people unless asked for fewer, and how many matched`, () => {
    const graph = graphOf(
      Array.from({ length: 25 }, (_, n) =>
        someone(`Ann Number${String(n)}`, { born: { year: 1800 + n } }),
      ),
    )
    const all = indexPeople(graph).search('ann')
    expect(all.people).toHaveLength(SEARCH_LIMIT)
    expect(all.total).toBe(25)
    const few = indexPeople(graph).search('ann', { limit: 5 })
    expect(few.people).toHaveLength(5)
    expect(few.total).toBe(25)
  })
})

describe('hints', () => {
  const oak = someone('Oak Brightwater')
  const elm = someone('Elm Brightwater')
  const unnamed = someone('')
  const hazel = someone('Hazel Brightwater')
  const rowan = someone('Rowan Quince')
  const birch = someone('Birch Brightwater')
  const fern = someone('Fern Brightwater')
  const graph = graphOf(
    [oak, elm, unnamed, hazel, rowan, birch, fern],
    [
      {
        id: nextId(),
        partners: [oak, elm].map((each) => each.id),
        children: [{ personId: hazel.id }],
      },
      { id: nextId(), partners: [hazel.id, rowan.id], children: [] },
      { id: nextId(), partners: [unnamed.id], children: [{ personId: fern.id }] },
    ],
  )
  const hintFor = (query: string) => indexPeople(graph).search(query).people[0]?.hint

  it('names the parents, to tell people with the same name apart', () => {
    expect(hintFor('hazel')).toEqual({ relation: 'child', personIds: [oak.id, elm.id] })
  })

  it('names partners when no parents are recorded', () => {
    expect(hintFor('rowan')).toEqual({ relation: 'partner', personIds: [hazel.id] })
    expect(hintFor('oak')).toEqual({ relation: 'partner', personIds: [elm.id] })
  })

  it('gives none when there is no one with a name to give', () => {
    expect(hintFor('birch')).toBeUndefined()
    expect(hintFor('fern')).toBeUndefined()
  })
})

describe('speed', () => {
  const GIVEN = ['Ann', 'Silas', 'Hazel', 'Rowan', 'Zoë', 'Abel', 'Mercy', 'Josiah', 'Wren', 'Kit']
  const SURNAMES = ['Quillfeather', 'Brightwater', 'Marrowdale', 'Fernsby', 'Ålund', 'Underhill']

  it('searches 10,000 people in under 50 ms, after indexing once', () => {
    const random = seeded(87)
    const pick = (words: string[]) => words[Math.floor(random() * words.length)] ?? ''
    const people = Array.from({ length: 10_000 }, () =>
      someone(`${pick(GIVEN)} ${pick(SURNAMES)}`, {
        otherNames: [`${pick(GIVEN)} ${pick(SURNAMES)}`],
        born: { year: 1600 + Math.floor(random() * 400) },
      }),
    )
    const index = indexPeople(graphOf(people))
    const start = Date.now()
    const queries = ['a', 'quill', 'zoe alund', 'hazel 1850', 'ro br', 'xyz']
    for (const query of queries) index.search(query)
    const each = (Date.now() - start) / queries.length
    // The target is 50 ms; CI machines are slower and busier, so allow five times that.
    expect(each).toBeLessThan(250)
  })
})
