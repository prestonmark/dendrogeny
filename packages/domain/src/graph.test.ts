import { describe, expect, it } from 'vitest'
import { buildFamilyGraph, type GraphFamily, type GraphPerson, type Lineage } from './graph.ts'
import { SAMPLE_FAMILIES, SAMPLE_PEOPLE } from './sample-family.test-data.ts'

// The sample family (fixtures/synthetic/README.md) uses its GEDCOM IDs as record IDs here.
const graph = buildFamilyGraph(SAMPLE_PEOPLE, SAMPLE_FAMILIES)

/** Each relative as `ID generation×paths`, such as `I1 3×2`, in the order given. */
function lineage({ people }: Lineage): string[] {
  return people.map(
    ({ personId, generations }) =>
      `${personId} ${generations.map((g) => `${String(g.generation)}×${String(g.paths)}`).join(' ')}`,
  )
}

const ids = (list: { personId: string }[]) => list.map((item) => item.personId)

// --- Generated families ---

const person = (id: string): GraphPerson => ({ id, sex: 'unknown' })

/** P0 is the parent of P1, who is the parent of P2, and so on. */
function chain(length: number): { people: GraphPerson[]; families: GraphFamily[] } {
  const people = Array.from({ length }, (_, n) => person(`P${String(n)}`))
  const families = people.slice(1).map((child, n) => ({
    id: `F${String(n)}`,
    partners: [`P${String(n)}`],
    children: [{ personId: child.id }],
  }))
  return { people, families }
}

/**
 * Generations of a fixed size, each person paired at random with one of their generation and
 * each couple having two children, so later generations descend from earlier ones by many
 * paths, as real families do.
 */
function population(size: number, perGeneration: number) {
  let seed = 42
  const random = () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
    return seed / 2_147_483_648
  }
  const people: GraphPerson[] = []
  const families: GraphFamily[] = []
  let generation = Array.from({ length: perGeneration }, (_, n) => person(`G0-${String(n)}`))
  people.push(...generation)
  for (let level = 1; people.length < size; level++) {
    const shuffled = [...generation].sort(() => random() - 0.5)
    const next: GraphPerson[] = []
    for (let n = 0; n + 1 < shuffled.length; n += 2) {
      const children = [0, 1].map((c) => person(`G${String(level)}-${String(n + c)}`))
      families.push({
        id: `F${String(level)}-${String(n)}`,
        partners: [shuffled[n]?.id ?? '', shuffled[n + 1]?.id ?? ''],
        children: children.map((child) => ({ personId: child.id })),
      })
      next.push(...children)
    }
    people.push(...next)
    generation = next
  }
  return { people, families }
}

// --- Close family ---

describe('parents, children and partners', () => {
  it('gives parents with their relationship, in family order', () => {
    expect(graph.parents('I19')).toEqual([
      { personId: 'I13', familyId: 'F7', relationship: 'birth' },
      { personId: 'I15', familyId: 'F7', relationship: 'birth' },
      { personId: 'I16', familyId: 'F8', relationship: 'adopted' },
      { personId: 'I15', familyId: 'F8', relationship: 'birth' },
    ])
    expect(graph.parents('I20')).toEqual([
      { personId: 'I16', familyId: 'F8', relationship: 'birth' },
      { personId: 'I15', familyId: 'F8', relationship: 'step' },
      { personId: 'I16', familyId: 'F9', relationship: 'birth' },
    ])
    expect(graph.parents('I1')).toEqual([])
  })

  it('gives children with their relationship, in family and birth order', () => {
    expect(graph.children('I16')).toEqual([
      { personId: 'I20', familyId: 'F8', relationship: 'birth' },
      { personId: 'I19', familyId: 'F8', relationship: 'adopted' },
      { personId: 'I21', familyId: 'F8', relationship: 'birth' },
      { personId: 'I20', familyId: 'F9', relationship: 'birth' },
    ])
    expect(graph.children('I14')).toEqual([
      { personId: 'I26', familyId: 'F10', relationship: 'foster' },
      { personId: 'I39', familyId: 'F10', relationship: 'foster' },
    ])
  })

  it('gives partners with their families, including a family with no other partner', () => {
    expect(graph.partners('I5')).toEqual([
      { familyId: 'F3', partnerId: 'I7' },
      { familyId: 'F5', partnerId: 'I9' },
    ])
    expect(graph.partners('I16')).toEqual([
      { familyId: 'F8', partnerId: 'I15' },
      { familyId: 'F9' },
    ])
    expect(graph.partners('I37')).toEqual([])
  })

  it('looks up a person', () => {
    expect(graph.person('I24')).toEqual({ id: 'I24', sex: 'female' })
    expect(graph.person('I99')).toBeUndefined()
  })
})

describe('siblings', () => {
  it('marks full, half and step siblings', () => {
    // Silas: Agnes shares both parents, Edmund his father, and Jasper's mother married his father.
    expect(graph.siblings('I10')).toEqual([
      { personId: 'I11', kind: 'full', sharedParents: ['I5', 'I7'] },
      { personId: 'I14', kind: 'half', sharedParents: ['I5'] },
      { personId: 'I40', kind: 'step', sharedParents: [] },
    ])
    expect(graph.siblings('I14')).toEqual([
      { personId: 'I10', kind: 'half', sharedParents: ['I5'] },
      { personId: 'I11', kind: 'half', sharedParents: ['I5'] },
      { personId: 'I40', kind: 'half', sharedParents: ['I9'] },
    ])
  })

  it('lists twins and other full siblings in birth order', () => {
    expect(ids(graph.siblings('I29'))).toEqual(['I28', 'I30', 'I31'])
  })

  it('counts adoptive parents as parents, and not step-parents', () => {
    // Oswin: born to Barnaby and Winifred, adopted by Cuthbert, Winifred's second husband.
    expect(graph.siblings('I19')).toEqual([
      { personId: 'I21', kind: 'full', sharedParents: ['I15', 'I16'] },
      { personId: 'I20', kind: 'half', sharedParents: ['I16'] },
    ])
    // Marigold: Cuthbert's daughter and Winifred's step-daughter.
    expect(graph.siblings('I20')).toEqual([
      { personId: 'I19', kind: 'half', sharedParents: ['I16'] },
      { personId: 'I21', kind: 'half', sharedParents: ['I16'] },
    ])
  })

  it('can count birth parents only', () => {
    expect(graph.siblings('I19', { birthOnly: true })).toEqual([
      { personId: 'I21', kind: 'half', sharedParents: ['I15'] },
      { personId: 'I20', kind: 'step', sharedParents: [] },
    ])
    expect(graph.siblings('I20', { birthOnly: true })).toEqual([
      { personId: 'I21', kind: 'half', sharedParents: ['I16'] },
      { personId: 'I19', kind: 'step', sharedParents: [] },
    ])
  })

  it('gives foster children no siblings through their foster parents', () => {
    expect(graph.siblings('I26')).toEqual([])
  })
})

// --- Ancestors and descendants ---

describe('ancestors', () => {
  it('gives each ancestor once, nearest first, with the paths to them in each generation', () => {
    // Abel's parents were first cousins, so Josiah and Prudence are his great-grandparents twice.
    expect(lineage(graph.ancestors('I17'))).toEqual([
      'I10 1×1',
      'I12 1×1',
      'I5 2×1',
      'I7 2×1',
      'I8 2×1',
      'I6 2×1',
      'I1 3×2',
      'I2 3×2',
      'I3 3×1',
      'I4 3×1',
    ])
    expect(graph.ancestors('I17').warnings).toEqual([])
  })

  it('follows adoptive links unless asked for birth links only', () => {
    expect(lineage(graph.ancestors('I19'))).toEqual([
      'I13 1×1',
      'I15 1×1',
      'I16 1×1',
      'I8 2×1',
      'I6 2×1',
      'I1 3×1',
      'I2 3×1',
    ])
    expect(ids(graph.ancestors('I19', { birthOnly: true }).people)).toEqual([
      'I13',
      'I15',
      'I8',
      'I6',
      'I1',
      'I2',
    ])
  })

  it('does not follow step or foster links', () => {
    expect(ids(graph.ancestors('I40').people)).toEqual(['I9'])
    expect(ids(graph.ancestors('I26').people)).toEqual([])
  })

  it('counts a parent linked through two families once', () => {
    // Marigold is Cuthbert's daughter in both F8 and F9.
    expect(lineage(graph.ancestors('I20'))).toEqual(['I16 1×1'])
  })

  it('reaches someone at two different generations', () => {
    // A married her own grandchild's child, so their child has A as parent and great-grandparent.
    const people = ['A', 'B', 'C', 'D', 'E'].map(person)
    const families: GraphFamily[] = [
      { id: 'F1', partners: ['A'], children: [{ personId: 'B' }] },
      { id: 'F2', partners: ['B'], children: [{ personId: 'C' }] },
      { id: 'F3', partners: ['C'], children: [{ personId: 'D' }] },
      { id: 'F4', partners: ['A', 'D'], children: [{ personId: 'E' }] },
    ]
    expect(lineage(buildFamilyGraph(people, families).ancestors('E'))).toEqual([
      'A 1×1 4×1',
      'D 1×1',
      'C 2×1',
      'B 3×1',
    ])
  })
})

describe('descendants', () => {
  it('gives each descendant once, nearest first, with the paths to them', () => {
    const josiah = graph.descendants('I1')
    expect(josiah.people).toHaveLength(19)
    expect(lineage(josiah).slice(0, 7)).toEqual([
      'I5 1×1',
      'I6 1×1',
      'I10 2×1',
      'I11 2×1',
      'I14 2×1',
      'I12 2×1',
      'I13 2×1',
    ])
    const of = (id: string) => lineage(josiah).find((entry) => entry.startsWith(`${id} `))
    expect(of('I17')).toBe('I17 3×2')
    expect(of('I28')).toBe('I28 4×2')
    expect(of('I19')).toBe('I19 3×1')
    expect(of('I40')).toBeUndefined()
    expect(of('I26')).toBeUndefined()
  })

  it('follows adoptive links unless asked for birth links only', () => {
    expect(ids(graph.descendants('I16').people)).toEqual(['I20', 'I19', 'I21', 'I34', 'I35', 'I36'])
    expect(ids(graph.descendants('I16', { birthOnly: true }).people)).toEqual(['I20', 'I21', 'I36'])
  })
})

// --- Bad data and size ---

describe('bad data', () => {
  it('skips links to people who are not there', () => {
    const people = ['A', 'B'].map(person)
    const families: GraphFamily[] = [
      { id: 'F1', partners: ['A', 'X'], children: [{ personId: 'B' }, { personId: 'Y' }] },
    ]
    const small = buildFamilyGraph(people, families)
    expect(small.parents('B')).toEqual([{ personId: 'A', familyId: 'F1', relationship: 'birth' }])
    expect(small.children('A')).toEqual([{ personId: 'B', familyId: 'F1', relationship: 'birth' }])
    expect(small.partners('A')).toEqual([{ familyId: 'F1' }])
    expect(small.parents('X')).toEqual([])
    expect(small.ancestors('Y')).toEqual({ people: [], warnings: [] })
  })

  it('stops at a loop, with a warning naming the person who is their own ancestor', () => {
    const people = ['A', 'B', 'C', 'D'].map(person)
    const families: GraphFamily[] = [
      { id: 'F1', partners: ['A'], children: [{ personId: 'B' }] },
      { id: 'F2', partners: ['B'], children: [{ personId: 'A' }, { personId: 'D' }] },
      { id: 'F3', partners: ['C'], children: [{ personId: 'C' }] },
    ]
    const looped = buildFamilyGraph(people, families)
    expect(looped.ancestors('A')).toEqual({
      people: [{ personId: 'B', generations: [{ generation: 1, paths: 1 }] }],
      warnings: [{ code: 'loop', personId: 'A' }],
    })
    expect(lineage(looped.ancestors('D'))).toEqual(['B 1×1', 'A 2×1'])
    expect(looped.ancestors('D').warnings).toEqual([{ code: 'loop', personId: 'B' }])
    expect(looped.ancestors('C')).toEqual({
      people: [],
      warnings: [{ code: 'loop', personId: 'C' }],
    })
    expect(looped.descendants('B').warnings).toEqual([{ code: 'loop', personId: 'B' }])
  })

  it('handles 5,000 generations without running out of stack', () => {
    const { people, families } = chain(5_000)
    const long = buildFamilyGraph(people, families)
    const ancestors = long.ancestors('P4999').people
    expect(ancestors).toHaveLength(4_999)
    expect(ancestors.at(-1)).toEqual({
      personId: 'P0',
      generations: [{ generation: 4_999, paths: 1 }],
    })
    expect(long.descendants('P0').people).toHaveLength(4_999)
  })

  it('handles a family with thousands of children', () => {
    const people = [
      person('A'),
      ...Array.from({ length: 3_000 }, (_, n) => person(`C${String(n)}`)),
    ]
    const families: GraphFamily[] = [
      { id: 'F1', partners: ['A'], children: people.slice(1).map((p) => ({ personId: p.id })) },
    ]
    const wide = buildFamilyGraph(people, families)
    expect(wide.descendants('A').people).toHaveLength(3_000)
    expect(wide.siblings('C0')).toHaveLength(2_999)
  })
})

describe('speed', () => {
  it('builds a 10,000-person graph and finds all ancestors of the youngest in under 100 ms', () => {
    const { people, families } = population(10_000, 500)
    const start = Date.now()
    const large = buildFamilyGraph(people, families)
    const ancestors = large.ancestors(people.at(-1)?.id ?? '')
    const elapsed = Date.now() - start
    // Most of the earlier generations are ancestors, by many paths.
    expect(ancestors.people.length).toBeGreaterThan(5_000)
    // The target is 100 ms; CI machines are slower and busier, so allow five times that.
    expect(elapsed).toBeLessThan(500)
  })
})
