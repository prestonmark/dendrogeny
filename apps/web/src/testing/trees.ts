import type {
  ChildRelationship,
  TreeGraph,
  TreeGraphFamily,
  TreeGraphPerson,
} from '@dendrogeny/domain'

// For tests only: made-up trees (CLAUDE.md), built by hand or generated from a seed. IDs are
// readable names rather than UUIDs, so a failing layout test says who is where.

export interface TreeBuilder {
  /** Adds a person whose ID is the name given. */
  person(id: string, sex?: TreeGraphPerson['sex']): string
  /**
   * Adds a family, in file order. A child given as `[id, { parentId: relationship }]` has
   * those relationships; any other parent is a birth parent.
   */
  family(
    partners: string[],
    children?: (string | [string, Record<string, ChildRelationship>])[],
    options?: { id?: string; year?: number },
  ): string
  graph(): TreeGraph
}

export function treeBuilder(): TreeBuilder {
  const people: TreeGraphPerson[] = []
  const families: TreeGraphFamily[] = []
  return {
    person(id, sex = 'unknown') {
      people.push({ id, sex, name: id })
      return id
    },
    family(partners, children = [], { id, year } = {}) {
      const familyId = id ?? `family-${String(families.length + 1)}`
      families.push({
        id: familyId,
        ...(year !== undefined && { year }),
        partners,
        children: children.map((child) =>
          typeof child === 'string'
            ? { personId: child }
            : { personId: child[0], relationships: child[1] },
        ),
      })
      return familyId
    },
    graph: () => ({ treeVersion: 1, people: [...people], families: [...families] }),
  }
}

/** A small, fast pseudo-random generator, so generated trees are the same on every run. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

const RELATIONSHIPS: ChildRelationship[] = [
  'birth',
  'adopted',
  'step',
  'foster',
  'other',
  'unknown',
]

/**
 * A messy tree: people with no family, single parents, several partners, children in more than
 * one family, every kind of relationship, missing years, and occasional loops and repeats.
 */
export function randomTree(seed: number, size = 60): TreeGraph {
  const random = seededRandom(seed)
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T
  const builder = treeBuilder()
  const ids = Array.from({ length: size }, (_, index) => builder.person(`p${String(index)}`))
  const familyCount = Math.floor(size * 0.6)
  for (let index = 0; index < familyCount; index += 1) {
    const partnerCount = pick([0, 1, 2, 2, 2])
    const partners = [...new Set(Array.from({ length: partnerCount }, () => pick(ids)))]
    const children = [
      ...new Set(Array.from({ length: pick([0, 1, 2, 3, 4]) }, () => pick(ids))),
    ].filter((child) => !partners.includes(child))
    builder.family(
      partners,
      children.map((child) => {
        const other = partners[1]
        return other !== undefined && random() < 0.3
          ? [child, { [other]: pick(RELATIONSHIPS) }]
          : child
      }),
      random() < 0.5 ? { year: 1700 + Math.floor(random() * 200) } : {},
    )
  }
  return builder.graph()
}

/**
 * A large tree shaped like a real one: generations of couples, each with a few children,
 * most of whom marry someone from outside the tree. About `size` people.
 */
export function largeTree(size: number, seed = 1): TreeGraph {
  const random = seededRandom(seed)
  const builder = treeBuilder()
  let count = 0
  const newPerson = () => builder.person(`p${String(count++)}`)
  let generation = [newPerson()]
  while (count < size) {
    const next: string[] = []
    for (const person of generation) {
      if (count >= size) break
      const partnerships = random() < 0.15 ? 2 : 1
      for (let partnership = 0; partnership < partnerships && count < size; partnership += 1) {
        const partner = newPerson()
        const children = Array.from({ length: 1 + Math.floor(random() * 4) }, newPerson)
        builder.family([person, partner], children, { year: 1700 + Math.floor(random() * 300) })
        next.push(...children)
      }
    }
    generation = next.length > 0 ? next : [newPerson()]
  }
  return builder.graph()
}
