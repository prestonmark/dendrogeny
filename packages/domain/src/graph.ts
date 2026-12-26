import type { ChildRelationship, Person } from './records.ts'

/**
 * Family questions answered in memory: parents, children, partners, siblings, ancestors and
 * descendants. The browser builds the graph from the tree it downloads (ADR 0002), and the API
 * can do the same. Lookups use indexes built once, and long or looping family lines are walked
 * without recursion, so bad data can't hang or overflow anything.
 */

export interface GraphPerson {
  id: string
  sex: Person['sex']
}

export interface GraphFamily {
  id: string
  partners: readonly string[]
  children: readonly {
    personId: string
    /** Keyed by partner ID; a partner with no entry is a birth parent. */
    relationships?: Readonly<Partial<Record<string, ChildRelationship>>> | undefined
  }[]
}

export interface ParentLink {
  personId: string
  familyId: string
  relationship: ChildRelationship
}

export type ChildLink = ParentLink

export interface PartnerLink {
  familyId: string
  /** Missing when the family has no other partner. */
  partnerId?: string
}

export interface Sibling {
  personId: string
  /**
   * Full siblings share two parents or more, half siblings one. Step siblings share none, but
   * a parent of one is a partner of a parent of the other.
   */
  kind: 'full' | 'half' | 'step'
  sharedParents: string[]
}

export interface Lineal {
  personId: string
  /** Each generation the person is reached at, nearest first, with how many paths lead there. */
  generations: { generation: number; paths: number }[]
}

export interface GraphWarning {
  /** Someone is their own ancestor. The link that closes the loop is not followed. */
  code: 'loop'
  personId: string
}

export interface Lineage {
  /** Nearest first. */
  people: Lineal[]
  warnings: GraphWarning[]
}

export interface GraphOptions {
  /**
   * Follow birth links only. Otherwise adoptive links and links of unknown type are followed
   * too; step, foster and other links never are.
   */
  birthOnly?: boolean
}

export interface FamilyGraph {
  person(id: string): GraphPerson | undefined
  parents(id: string): ParentLink[]
  children(id: string): ChildLink[]
  partners(id: string): PartnerLink[]
  siblings(id: string, options?: GraphOptions): Sibling[]
  ancestors(id: string, options?: GraphOptions): Lineage
  descendants(id: string, options?: GraphOptions): Lineage
}

const LINEAGE: ReadonlySet<ChildRelationship> = new Set(['birth', 'adopted', 'unknown'])

interface ChildMembership {
  family: GraphFamily
  relationships: GraphFamily['children'][number]['relationships']
}

export function buildFamilyGraph(
  people: readonly GraphPerson[],
  families: readonly GraphFamily[],
): FamilyGraph {
  return new Graph(people, families)
}

class Graph implements FamilyGraph {
  private readonly people = new Map<string, GraphPerson>()
  private readonly asChild = new Map<string, ChildMembership[]>()
  private readonly asPartner = new Map<string, GraphFamily[]>()

  constructor(people: readonly GraphPerson[], families: readonly GraphFamily[]) {
    for (const person of people) if (!this.people.has(person.id)) this.people.set(person.id, person)
    for (const family of families) {
      for (const partner of new Set(family.partners)) {
        if (this.people.has(partner)) push(this.asPartner, partner, family)
      }
      const seen = new Set<string>()
      for (const child of family.children) {
        if (seen.has(child.personId) || !this.people.has(child.personId)) continue
        seen.add(child.personId)
        push(this.asChild, child.personId, { family, relationships: child.relationships })
      }
    }
  }

  person(id: string): GraphPerson | undefined {
    return this.people.get(id)
  }

  parents(id: string): ParentLink[] {
    const links: ParentLink[] = []
    for (const { family, relationships } of this.asChild.get(id) ?? []) {
      for (const partner of new Set(family.partners)) {
        if (!this.people.has(partner)) continue
        links.push({
          personId: partner,
          familyId: family.id,
          relationship: relationships?.[partner] ?? 'birth',
        })
      }
    }
    return links
  }

  children(id: string): ChildLink[] {
    const links: ChildLink[] = []
    for (const family of this.asPartner.get(id) ?? []) {
      const seen = new Set<string>()
      for (const child of family.children) {
        if (seen.has(child.personId) || !this.people.has(child.personId)) continue
        seen.add(child.personId)
        links.push({
          personId: child.personId,
          familyId: family.id,
          relationship: child.relationships?.[id] ?? 'birth',
        })
      }
    }
    return links
  }

  partners(id: string): PartnerLink[] {
    return (this.asPartner.get(id) ?? []).map((family) => {
      const partnerId = family.partners.find((other) => other !== id && this.people.has(other))
      return partnerId === undefined ? { familyId: family.id } : { familyId: family.id, partnerId }
    })
  }

  siblings(id: string, options: GraphOptions = {}): Sibling[] {
    const mine = this.lineageParents(id, options)
    const siblings: Sibling[] = []
    const seen = new Set([id])

    for (const parent of mine) {
      for (const child of this.lineageChildren(parent, options)) {
        if (seen.has(child)) continue
        seen.add(child)
        const theirs = new Set(this.lineageParents(child, options))
        const sharedParents = mine.filter((candidate) => theirs.has(candidate))
        siblings.push({
          personId: child,
          kind: sharedParents.length >= 2 ? 'full' : 'half',
          sharedParents,
        })
      }
    }
    // Everyone sharing a parent is found above, so the rest share none.
    for (const parent of mine) {
      for (const { partnerId } of this.partners(parent)) {
        if (partnerId === undefined) continue
        for (const child of this.lineageChildren(partnerId, options)) {
          if (seen.has(child)) continue
          seen.add(child)
          siblings.push({ personId: child, kind: 'step', sharedParents: [] })
        }
      }
    }
    return siblings
  }

  ancestors(id: string, options: GraphOptions = {}): Lineage {
    return this.lineage(id, (person) => this.lineageParents(person, options))
  }

  descendants(id: string, options: GraphOptions = {}): Lineage {
    return this.lineage(id, (person) => this.lineageChildren(person, options))
  }

  // --- Lineage ---

  private follows(relationship: ChildRelationship, options: GraphOptions): boolean {
    return options.birthOnly === true ? relationship === 'birth' : LINEAGE.has(relationship)
  }

  /** Each parent once, in the order their links are listed. */
  private lineageParents(id: string, options: GraphOptions): string[] {
    const parents = new Set<string>()
    for (const link of this.parents(id)) {
      if (this.follows(link.relationship, options)) parents.add(link.personId)
    }
    return [...parents]
  }

  private lineageChildren(id: string, options: GraphOptions): string[] {
    const children = new Set<string>()
    for (const link of this.children(id)) {
      if (this.follows(link.relationship, options)) children.add(link.personId)
    }
    return [...children]
  }

  /**
   * Everyone reached from `start` by following `next`. A depth-first walk finds them and the
   * links that close a loop, which are dropped; what's left has no loops, so the paths to each
   * person can be counted in one pass in dependency order. A breadth-first walk gives the order
   * of the result, nearest first.
   */
  private lineage(start: string, next: (id: string) => string[]): Lineage {
    if (!this.people.has(start)) return { people: [], warnings: [] }

    const links = new Map<string, string[]>([[start, []]])
    const onPath = new Set([start])
    const loops = new Set<string>()
    const stack = [{ id: start, targets: next(start), index: 0 }]
    for (let frame = stack.at(-1); frame !== undefined; frame = stack.at(-1)) {
      const target = frame.targets[frame.index++]
      if (target === undefined) {
        onPath.delete(frame.id)
        stack.pop()
        continue
      }
      if (onPath.has(target)) {
        loops.add(target)
        continue
      }
      links.get(frame.id)?.push(target)
      if (!links.has(target)) {
        links.set(target, [])
        onPath.add(target)
        stack.push({ id: target, targets: next(target), index: 0 })
      }
    }

    // Count paths in dependency order: a person once everyone leading to them is counted.
    const waiting = new Map<string, number>()
    for (const targets of links.values()) {
      for (const target of targets) waiting.set(target, (waiting.get(target) ?? 0) + 1)
    }
    const paths = new Map<string, Map<number, number>>([[start, new Map([[0, 1]])]])
    const ready = [start]
    for (let index = 0; index < ready.length; index++) {
      const id = ready[index] ?? ''
      const from = paths.get(id) ?? new Map<number, number>()
      for (const target of links.get(id) ?? []) {
        const to = paths.get(target) ?? new Map<number, number>()
        for (const [generation, count] of from) {
          to.set(generation + 1, (to.get(generation + 1) ?? 0) + count)
        }
        paths.set(target, to)
        const left = (waiting.get(target) ?? 0) - 1
        waiting.set(target, left)
        if (left === 0) ready.push(target)
      }
    }

    const order = [start]
    const seen = new Set(order)
    for (let index = 0; index < order.length; index++) {
      for (const target of links.get(order[index] ?? '') ?? []) {
        if (seen.has(target)) continue
        seen.add(target)
        order.push(target)
      }
    }

    return {
      people: order.slice(1).map((personId) => ({
        personId,
        generations: [...(paths.get(personId) ?? [])]
          .sort(([a], [b]) => a - b)
          .map(([generation, count]) => ({ generation, paths: count })),
      })),
      warnings: [...loops].map((personId) => ({ code: 'loop', personId })),
    }
  }
}

function push<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}
