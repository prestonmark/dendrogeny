import { describe, expect, it } from 'vitest'
import { buildFamilyGraph, type FamilyGraph, type GraphFamily, type GraphPerson } from './graph.ts'
import { person, population, realisticTree, seeded } from './generated-families.test-data.ts'
import { findRelationships, type RelationshipOptions } from './relationships.ts'
import { SAMPLE_FAMILIES, SAMPLE_PEOPLE } from './sample-family.test-data.ts'

// The sample family (fixtures/synthetic/README.md), by first name.
const ID: Record<string, string> = {
  Josiah: 'I1',
  Prudence: 'I2',
  Ezekiel: 'I3',
  Mercy: 'I4',
  Nathaniel: 'I5',
  Hester: 'I6',
  Charity: 'I7',
  Jonas: 'I8',
  Rosalind: 'I9',
  Silas: 'I10',
  Agnes: 'I11',
  Temperance: 'I12',
  Barnaby: 'I13',
  Edmund: 'I14',
  Winifred: 'I15',
  Cuthbert: 'I16',
  Abel: 'I17',
  Patience: 'I18',
  Oswin: 'I19',
  Marigold: 'I20',
  Linnea: 'I21',
  Lydia: 'I22',
  Ambrose: 'I23',
  Zoë: 'I24',
  Cornelius: 'I25',
  Tobias: 'I26',
  Horatio: 'I27',
  Gideon: 'I28',
  Clementine: 'I29',
  Cordelia: 'I30',
  Rupert: 'I31',
  Honora: 'I32',
  Felix: 'I33',
  Aurelie: 'I34',
  Lucien: 'I35',
  Posy: 'I36',
  Margery: 'I37',
  Unnamed: 'I38',
  Wren: 'I39',
  Jasper: 'I40',
}

const sample = buildFamilyGraph(SAMPLE_PEOPLE, SAMPLE_FAMILIES)

/** What b is to a, every relationship joined with semicolons, closest first. */
function names(graph: FamilyGraph, a: string, b: string, options?: RelationshipOptions): string {
  return findRelationships(graph, a, b, options)
    .map((relationship) => relationship.name)
    .join('; ')
}

/** Whether two people are directly linked: parent, child or partner, of any kind. */
function linked(graph: FamilyGraph, from: string, to: string): boolean {
  return (
    graph.parents(from).some((link) => link.personId === to) ||
    graph.children(from).some((link) => link.personId === to) ||
    graph.partners(from).some((link) => link.partnerId === to)
  )
}

// --- The sample family ---

/** [a, b, what b is to a]. */
const SAMPLE_PAIRS: [string, string, string][] = [
  ['Abel', 'Abel', 'same person'],
  // Abel's parents, Silas and Temperance, are first cousins.
  ['Abel', 'Silas', 'father; first cousin once removed'],
  ['Abel', 'Temperance', 'mother; first cousin once removed'],
  ['Abel', 'Josiah', 'great-grandfather'],
  ['Abel', 'Agnes', 'aunt; first cousin once removed'],
  ['Abel', 'Patience', 'sister; second cousin'],
  ['Abel', 'Edmund', 'half-uncle; first cousin once removed'],
  ['Silas', 'Temperance', 'wife; first cousin'],
  ['Temperance', 'Abel', 'son; first cousin once removed'],
  ['Agnes', 'Abel', 'nephew; first cousin once removed'],
  ['Josiah', 'Abel', 'great-grandson'],
  // Half and step siblings, and step parents.
  ['Silas', 'Edmund', 'half-brother'],
  ['Silas', 'Jasper', 'stepbrother'],
  ['Silas', 'Rosalind', 'stepmother'],
  ['Rosalind', 'Silas', 'stepson'],
  ['Jasper', 'Rosalind', 'mother'],
  ['Jasper', 'Nathaniel', 'stepfather'],
  ['Jasper', 'Edmund', 'half-brother'],
  // Oswin is Winifred's son, adopted by her second husband Cuthbert.
  ['Oswin', 'Cuthbert', 'adoptive father'],
  ['Cuthbert', 'Oswin', 'adopted son'],
  ['Oswin', 'Barnaby', 'father'],
  ['Oswin', 'Linnea', 'half-sister; adoptive sister'],
  ['Oswin', 'Temperance', 'aunt'],
  ['Posy', 'Oswin', 'half-uncle; adoptive uncle'],
  // Marigold is Cuthbert's daughter, and Winifred's stepdaughter.
  ['Marigold', 'Winifred', 'stepmother'],
  ['Winifred', 'Marigold', 'stepdaughter'],
  ['Marigold', 'Oswin', 'adoptive brother'],
  ['Marigold', 'Linnea', 'half-sister'],
  // Edmund and Cornelius foster Tobias and Wren.
  ['Edmund', 'Cornelius', 'husband'],
  ['Tobias', 'Edmund', 'foster father'],
  ['Edmund', 'Tobias', 'foster son'],
  ['Tobias', 'Wren', 'foster sibling'],
  ['Wren', 'Tobias', 'foster brother'],
  // In-laws.
  ['Abel', 'Lydia', 'wife'],
  ['Lydia', 'Silas', 'father-in-law'],
  ['Silas', 'Lydia', 'daughter-in-law'],
  ['Lydia', 'Patience', 'sister-in-law'],
  ['Ambrose', 'Abel', 'brother-in-law'],
  ['Abel', 'Ambrose', 'brother-in-law'],
  ['Nathaniel', 'Temperance', 'daughter-in-law; niece'],
  // The youngest generation.
  ['Gideon', 'Josiah', 'great-great-grandfather'],
  ['Gideon', 'Honora', 'first cousin; third cousin'],
  ['Clementine', 'Cordelia', 'sister'],
  ['Aurelie', 'Abel', 'first cousin once removed; second cousin once removed'],
  // Unknown sex.
  ['Unnamed', 'Patience', 'mother'],
  ['Patience', 'Unnamed', 'child'],
  ['Honora', 'Unnamed', 'sibling'],
  ['Abel', 'Unnamed', 'niece or nephew; second cousin once removed'],
  // Further away. Zoë is married to Abel's first cousin Oswin.
  ['Abel', 'Zoë', 'related by marriage'],
  ['Abel', 'Margery', 'no relationship found'],
]

describe('the sample family', () => {
  it.each(SAMPLE_PAIRS)('%s to %s: %s', (a, b, expected) => {
    expect(names(sample, ID[a] ?? '', ID[b] ?? '')).toBe(expected)
  })

  it('gives each path as a chain of parents, children and partners, from a to b', () => {
    for (const [a, b] of SAMPLE_PAIRS) {
      for (const { path } of findRelationships(sample, ID[a] ?? '', ID[b] ?? '')) {
        if (path.length === 0) continue
        expect(path[0]).toBe(ID[a])
        expect(path.at(-1)).toBe(ID[b])
        for (let n = 1; n < path.length; n++) {
          expect(linked(sample, path[n - 1] ?? '', path[n] ?? '')).toBe(true)
        }
      }
    }
  })

  it('lists the closest first', () => {
    for (const [a, b] of SAMPLE_PAIRS) {
      const lengths = findRelationships(sample, ID[a] ?? '', ID[b] ?? '').map((r) => r.path.length)
      expect(lengths).toEqual([...lengths].sort((x, y) => x - y))
    }
  })

  it('gives the common ancestors and the path through them', () => {
    expect(findRelationships(sample, 'I17', 'I11')).toEqual([
      {
        name: 'aunt',
        kind: 'blood',
        commonAncestors: ['I5', 'I7'],
        path: ['I17', 'I10', 'I5', 'I11'],
      },
      {
        name: 'first cousin once removed',
        kind: 'blood',
        commonAncestors: ['I1', 'I2'],
        path: ['I17', 'I12', 'I6', 'I1', 'I5', 'I11'],
      },
    ])
    expect(findRelationships(sample, 'I28', 'I1')).toEqual([
      {
        name: 'great-great-grandfather',
        kind: 'blood',
        commonAncestors: ['I1'],
        path: ['I28', 'I17', 'I10', 'I5', 'I1'],
      },
    ])
  })

  it('marks adoptive relationships, and keeps them apart from blood ones', () => {
    expect(findRelationships(sample, 'I19', 'I21')).toEqual([
      { name: 'half-sister', kind: 'blood', commonAncestors: ['I15'], path: ['I19', 'I15', 'I21'] },
      {
        name: 'adoptive sister',
        kind: 'adoptive',
        commonAncestors: ['I16'],
        path: ['I19', 'I16', 'I21'],
      },
    ])
  })

  it('gives partner, step, foster and in-law relationships with their path', () => {
    const only = (a: string, b: string) => findRelationships(sample, a, b)
    expect(only('I14', 'I25')).toEqual([
      { name: 'husband', kind: 'partner', commonAncestors: [], path: ['I14', 'I25'] },
    ])
    // A step link of her own is shorter than going through her father.
    expect(only('I20', 'I15')).toEqual([
      { name: 'stepmother', kind: 'step', commonAncestors: [], path: ['I20', 'I15'] },
    ])
    expect(only('I10', 'I9')).toEqual([
      { name: 'stepmother', kind: 'step', commonAncestors: [], path: ['I10', 'I5', 'I9'] },
    ])
    expect(only('I10', 'I40')).toEqual([
      { name: 'stepbrother', kind: 'step', commonAncestors: [], path: ['I10', 'I5', 'I9', 'I40'] },
    ])
    expect(only('I26', 'I39')).toEqual([
      { name: 'foster sibling', kind: 'foster', commonAncestors: [], path: ['I26', 'I14', 'I39'] },
    ])
    expect(only('I22', 'I18')).toEqual([
      {
        name: 'sister-in-law',
        kind: 'in-law',
        commonAncestors: [],
        path: ['I22', 'I17', 'I10', 'I18'],
      },
    ])
    expect(only('I17', 'I23')).toEqual([
      {
        name: 'brother-in-law',
        kind: 'in-law',
        commonAncestors: [],
        path: ['I17', 'I10', 'I18', 'I23'],
      },
    ])
  })

  it('finds the shortest path for a relationship by marriage', () => {
    const [found, ...rest] = findRelationships(sample, 'I17', 'I24')
    expect(rest).toEqual([])
    expect(found).toMatchObject({
      name: 'related by marriage',
      kind: 'marriage',
      commonAncestors: [],
    })
    // Abel, his mother, her parent, her brother Barnaby, his son Oswin, Oswin's wife Zoë.
    expect(found?.path).toHaveLength(6)
  })

  it('answers the same person and no relationship', () => {
    expect(findRelationships(sample, 'I17', 'I17')).toEqual([
      { name: 'same person', kind: 'same-person', commonAncestors: [], path: ['I17'] },
    ])
    expect(findRelationships(sample, 'I17', 'I37')).toEqual([
      { name: 'no relationship found', kind: 'none', commonAncestors: [], path: [] },
    ])
  })

  it('gives nothing for someone not in the tree', () => {
    expect(findRelationships(sample, 'I17', 'nobody')).toEqual([])
    expect(findRelationships(sample, 'nobody', 'I17')).toEqual([])
    expect(findRelationships(sample, 'nobody', 'nobody')).toEqual([])
  })

  it('stops at a limit, keeping the closest', () => {
    expect(names(sample, 'I17', 'I10', { limit: 1 })).toBe('father')
  })
})

// --- Generated lines of descent ---

interface Lines {
  /** Generations from a up to the common ancestors. 0 makes a the ancestor. */
  up: number
  /** Generations from the common ancestors down to b. 0 makes b the ancestor. */
  down: number
  /** b's sex; female unless given. */
  sex?: GraphPerson['sex']
  /** a's line descends from R and S, b's from R and S2, so they share only R. */
  half?: boolean
  /** The first child on a's line, or on b's when a is R, is adopted. */
  adopted?: boolean
}

/**
 * R and S at the top, with one line of descent `up` generations down to a and another `down`
 * generations down to b. Everyone between is of unknown sex and has a single parent.
 */
function lines({ up, down, sex = 'female', half = false, adopted = false }: Lines) {
  const people = [person('R', down === 0 ? sex : 'male'), person('S', 'female'), person('S2')]
  const withS: GraphFamily['children'][number][] = []
  const withS2: GraphFamily['children'][number][] = []
  const families: GraphFamily[] = [
    { id: 'FS', partners: ['R', 'S'], children: withS },
    { id: 'FS2', partners: ['R', 'S2'], children: withS2 },
  ]
  const line = (prefix: string, length: number, top: typeof withS, adopt: boolean) => {
    for (let n = 1; n <= length; n++) {
      const id = `${prefix}${String(n)}`
      people.push(person(id, prefix === 'B' && n === length ? sex : 'unknown'))
      if (n > 1) {
        families.push({
          id: `F${id}`,
          partners: [`${prefix}${String(n - 1)}`],
          children: [{ personId: id }],
        })
      } else if (adopt) {
        top.push({ personId: id, relationships: { R: 'adopted', S: 'adopted', S2: 'adopted' } })
      } else {
        top.push({ personId: id })
      }
    }
  }
  line('A', up, withS, adopted && up > 0)
  line('B', down, half ? withS2 : withS, adopted && up === 0)
  return {
    graph: buildFamilyGraph(people, families),
    a: up === 0 ? 'R' : `A${String(up)}`,
    b: down === 0 ? 'R' : `B${String(down)}`,
  }
}

const NAMED_LINES: [string, Lines][] = [
  // Ancestors.
  ['mother', { up: 1, down: 0 }],
  ['grandmother', { up: 2, down: 0 }],
  ['great-grandmother', { up: 3, down: 0 }],
  ['great-great-grandmother', { up: 4, down: 0 }],
  ['3rd great-grandmother', { up: 5, down: 0 }],
  ['4th great-grandmother', { up: 6, down: 0 }],
  ['11th great-grandmother', { up: 13, down: 0 }],
  ['12th great-grandmother', { up: 14, down: 0 }],
  ['13th great-grandmother', { up: 15, down: 0 }],
  ['21st great-grandmother', { up: 23, down: 0 }],
  ['22nd great-grandmother', { up: 24, down: 0 }],
  ['23rd great-grandmother', { up: 25, down: 0 }],
  ['111th great-grandmother', { up: 113, down: 0 }],
  ['father', { up: 1, down: 0, sex: 'male' }],
  ['grandfather', { up: 2, down: 0, sex: 'male' }],
  ['3rd great-grandfather', { up: 5, down: 0, sex: 'male' }],
  ['parent', { up: 1, down: 0, sex: 'unknown' }],
  ['great-grandparent', { up: 3, down: 0, sex: 'unknown' }],
  ['4th great-grandparent', { up: 6, down: 0, sex: 'unknown' }],
  ['adoptive grandmother', { up: 2, down: 0, adopted: true }],
  // Descendants.
  ['daughter', { up: 0, down: 1 }],
  ['granddaughter', { up: 0, down: 2 }],
  ['great-granddaughter', { up: 0, down: 3 }],
  ['3rd great-granddaughter', { up: 0, down: 5 }],
  ['son', { up: 0, down: 1, sex: 'male' }],
  ['great-great-grandson', { up: 0, down: 4, sex: 'male' }],
  ['child', { up: 0, down: 1, sex: 'unknown' }],
  ['grandchild', { up: 0, down: 2, sex: 'unknown' }],
  ['adopted granddaughter', { up: 0, down: 2, adopted: true }],
  // Siblings.
  ['sister', { up: 1, down: 1 }],
  ['brother', { up: 1, down: 1, sex: 'male' }],
  ['sibling', { up: 1, down: 1, sex: 'unknown' }],
  ['half-sister', { up: 1, down: 1, half: true }],
  ['half-brother', { up: 1, down: 1, half: true, sex: 'male' }],
  ['half-sibling', { up: 1, down: 1, half: true, sex: 'unknown' }],
  ['adoptive sister', { up: 1, down: 1, adopted: true }],
  // Aunts and uncles.
  ['aunt', { up: 2, down: 1 }],
  ['uncle', { up: 2, down: 1, sex: 'male' }],
  ['aunt or uncle', { up: 2, down: 1, sex: 'unknown' }],
  ['great-aunt', { up: 3, down: 1 }],
  ['great-uncle', { up: 3, down: 1, sex: 'male' }],
  ['great-aunt or great-uncle', { up: 3, down: 1, sex: 'unknown' }],
  ['great-great-aunt', { up: 4, down: 1 }],
  ['3rd great-aunt', { up: 5, down: 1 }],
  ['half-aunt', { up: 2, down: 1, half: true }],
  ['half-aunt or half-uncle', { up: 2, down: 1, half: true, sex: 'unknown' }],
  ['half great-aunt', { up: 3, down: 1, half: true }],
  ['adoptive aunt', { up: 2, down: 1, adopted: true }],
  // Nieces and nephews.
  ['niece', { up: 1, down: 2 }],
  ['nephew', { up: 1, down: 2, sex: 'male' }],
  ['niece or nephew', { up: 1, down: 2, sex: 'unknown' }],
  ['great-niece', { up: 1, down: 3 }],
  ['great-great-niece', { up: 1, down: 4 }],
  ['3rd great-niece', { up: 1, down: 5 }],
  ['half-niece', { up: 1, down: 2, half: true }],
  ['half great-nephew', { up: 1, down: 3, half: true, sex: 'male' }],
  // Cousins.
  ['first cousin', { up: 2, down: 2 }],
  ['first cousin', { up: 2, down: 2, sex: 'male' }],
  ['second cousin', { up: 3, down: 3 }],
  ['third cousin', { up: 4, down: 4 }],
  ['tenth cousin', { up: 11, down: 11 }],
  ['11th cousin', { up: 12, down: 12 }],
  ['12th cousin', { up: 13, down: 13 }],
  ['13th cousin', { up: 14, down: 14 }],
  ['21st cousin', { up: 22, down: 22 }],
  ['first cousin once removed', { up: 2, down: 3 }],
  ['first cousin once removed', { up: 3, down: 2 }],
  ['first cousin twice removed', { up: 2, down: 4 }],
  ['first cousin three times removed', { up: 2, down: 5 }],
  ['second cousin four times removed', { up: 3, down: 7 }],
  ['eighth cousin three times removed', { up: 9, down: 12 }],
  ['eighth cousin three times removed', { up: 12, down: 9 }],
  ['first cousin 11 times removed', { up: 2, down: 13 }],
  ['half first cousin', { up: 2, down: 2, half: true }],
  ['half second cousin once removed', { up: 3, down: 4, half: true }],
  ['adoptive first cousin', { up: 2, down: 2, adopted: true }],
]

describe('names', () => {
  it.each(NAMED_LINES)('%s', (expected, spec) => {
    const { graph, a, b } = lines(spec)
    expect(names(graph, a, b)).toBe(expected)
  })

  it('finds one relationship for every pair of lines up to twelve generations', () => {
    for (let up = 0; up <= 12; up++) {
      for (let down = 0; down <= 12; down++) {
        if (up === 0 && down === 0) continue
        const { graph, a, b } = lines({ up, down })
        const found = findRelationships(graph, a, b)
        expect(found).toHaveLength(1)
        expect(found[0]).toMatchObject({
          kind: 'blood',
          commonAncestors: up === 0 || down === 0 ? ['R'] : ['R', 'S'],
        })
        expect(found[0]?.path).toHaveLength(up + down + 1)
      }
    }
  })

  it('treats links of unknown type as birth', () => {
    const graph = buildFamilyGraph(
      [person('M', 'female'), person('C')],
      [
        {
          id: 'F',
          partners: ['M'],
          children: [{ personId: 'C', relationships: { M: 'unknown' } }],
        },
      ],
    )
    expect(findRelationships(graph, 'C', 'M')).toMatchObject([{ name: 'mother', kind: 'blood' }])
  })
})

describe('half and full', () => {
  const people = ['P', 'Q', 'K1', 'K2', 'K3', 'K4'].map((id) => person(id, 'female'))

  it('calls children of a family with one recorded parent full siblings', () => {
    const graph = buildFamilyGraph(people, [
      { id: 'F', partners: ['P'], children: [{ personId: 'K1' }, { personId: 'K2' }] },
    ])
    expect(findRelationships(graph, 'K1', 'K2')).toMatchObject([
      { name: 'sister', commonAncestors: ['P'] },
    ])
  })

  it('calls children of different families half siblings, even with no other parent recorded', () => {
    const graph = buildFamilyGraph(people, [
      { id: 'F1', partners: ['P'], children: [{ personId: 'K1' }] },
      { id: 'F2', partners: ['P'], children: [{ personId: 'K2' }] },
    ])
    expect(names(graph, 'K1', 'K2')).toBe('half-sister')
  })

  it('calls a single shared parent half when either child has another', () => {
    // Both are children of one family, but Q is K2's mother and only K1's stepmother.
    const graph = buildFamilyGraph(people, [
      {
        id: 'F',
        partners: ['P', 'Q'],
        children: [{ personId: 'K1', relationships: { Q: 'step' } }, { personId: 'K2' }],
      },
    ])
    expect(names(graph, 'K1', 'K2')).toBe('half-sister')
  })
})

describe('several relationships', () => {
  it('lists double first cousins once for each pair of grandparents', () => {
    // Two brothers married two sisters.
    const people = ['P1', 'P2', 'Q1', 'Q2', 'X1', 'X2', 'Y1', 'Y2', 'C1', 'C2'].map((id) =>
      person(id),
    )
    const family = (id: string, partners: string[], ...children: string[]): GraphFamily => ({
      id,
      partners,
      children: children.map((personId) => ({ personId })),
    })
    const graph = buildFamilyGraph(people, [
      family('FP', ['P1', 'P2'], 'X1', 'X2'),
      family('FQ', ['Q1', 'Q2'], 'Y1', 'Y2'),
      family('F1', ['X1', 'Y1'], 'C1'),
      family('F2', ['X2', 'Y2'], 'C2'),
    ])
    expect(findRelationships(graph, 'C1', 'C2')).toEqual([
      {
        name: 'first cousin',
        kind: 'blood',
        commonAncestors: ['P1', 'P2'],
        path: ['C1', 'X1', 'P1', 'X2', 'C2'],
      },
      {
        name: 'first cousin',
        kind: 'blood',
        commonAncestors: ['Q1', 'Q2'],
        path: ['C1', 'Y1', 'Q1', 'Y2', 'C2'],
      },
    ])
  })

  it('finishes when someone is their own ancestor', () => {
    // A is B's parent and B is A's parent; C is B's child.
    const graph = buildFamilyGraph(
      ['A', 'B', 'C'].map((id) => person(id)),
      [
        { id: 'F1', partners: ['A'], children: [{ personId: 'B' }] },
        { id: 'F2', partners: ['B'], children: [{ personId: 'A' }, { personId: 'C' }] },
      ],
    )
    expect(names(graph, 'C', 'A')).toContain('grandparent')
  })
})

// --- Speed ---

/** b found by walking `up` generations from a through random parents, then `down` through children. */
function relativeOf(graph: FamilyGraph, a: string, up: number, down: number, random: () => number) {
  const step = (links: { personId: string }[], from: string) =>
    links[Math.floor(random() * links.length)]?.personId ?? from
  let b = a
  for (let n = 0; n < up; n++) b = step(graph.parents(b), b)
  for (let n = 0; n < down; n++) b = step(graph.children(b), b)
  return b
}

/** The longest any pair takes, in milliseconds. */
function slowest(graph: FamilyGraph, pairs: [string, string][]): number {
  let longest = 0
  for (const [a, b] of pairs) {
    const start = Date.now()
    findRelationships(graph, a, b)
    longest = Math.max(longest, Date.now() - start)
  }
  return longest
}

describe('speed', () => {
  // The target is 50 ms a pair; CI machines are slower and busier, so allow five times that.
  const LIMIT_MS = 250

  it('answers any pair in a realistic 10,000-person tree in under 50 ms', () => {
    const { people, families } = realisticTree(10_000)
    const graph = buildFamilyGraph(people, families)
    const random = seeded(99)
    const anyone = () => people[Math.floor(random() * people.length)]?.id ?? ''
    const pairs: [string, string][] = []
    // Half the pairs are strangers; the rest relatives up to sixth cousins.
    for (let n = 0; n < 100; n++) pairs.push([anyone(), anyone()])
    for (let n = 0; n < 100; n++) {
      const a = anyone()
      const up = Math.floor(random() * 8)
      pairs.push([a, relativeOf(graph, a, up, Math.floor(random() * 8), random)])
    }
    const kinds = new Set(
      pairs.flatMap(([a, b]) => findRelationships(graph, a, b).map((r) => r.kind)),
    )
    expect(kinds).toContain('blood')
    expect(kinds).toContain('marriage')
    expect(slowest(graph, pairs)).toBeLessThan(LIMIT_MS)
  })

  it('stays quick when everyone is related to everyone many times over', () => {
    const { people, families } = population(10_000, 500)
    const graph = buildFamilyGraph(people, families)
    const youngest = people.slice(-500).map((p) => p.id)
    const pairs = Array.from({ length: 20 }, (_, n): [string, string] => [
      youngest[n] ?? '',
      youngest[499 - n] ?? '',
    ])
    for (const [a, b] of pairs) {
      const found = findRelationships(graph, a, b)
      // Only the closest ten by default; there are far more.
      expect(found.length).toBeGreaterThan(0)
      expect(found.length).toBeLessThanOrEqual(10)
      const lengths = found.map((r) => r.path.length)
      expect(lengths).toEqual([...lengths].sort((x, y) => x - y))
    }
    expect(slowest(graph, pairs)).toBeLessThan(LIMIT_MS)
  })
})
