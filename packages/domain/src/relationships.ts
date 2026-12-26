import { disjointLines, type Descent, type Line } from './disjoint-lines.ts'
import type { FamilyGraph, GraphPerson } from './graph.ts'
import type { ChildRelationship } from './records.ts'
import {
  CHILD_IN_LAW,
  FOSTER_CHILD,
  FOSTER_PARENT,
  FOSTER_SIBLING,
  PARENT_IN_LAW,
  PARTNER,
  SIBLING_IN_LAW,
  STEP_CHILD,
  STEP_PARENT,
  STEP_SIBLING,
  bloodName,
  word,
  type Forms,
} from './relationship-names.ts'

/**
 * How two people are related, worked out from the family graph: by blood or adoption through
 * common ancestors, as partners, or one step away by a step, foster or in-law link. Anyone
 * else connected is related by marriage.
 */

export type RelationshipKind =
  | 'same-person'
  | 'partner'
  | 'blood'
  | 'adoptive'
  | 'step'
  | 'foster'
  | 'in-law'
  | 'marriage'
  | 'none'

export interface Relationship {
  /** What b is to a, such as "first cousin once removed". */
  name: string
  kind: RelationshipKind
  /** For blood and adoptive relationships: the ancestors the line goes through, often a couple. */
  commonAncestors: string[]
  /** From a to b, each person a parent, child or partner of the next. Empty when unrelated. */
  path: string[]
}

export interface RelationshipOptions {
  /** The most relationships to give, closest first. 10 unless given. */
  limit?: number
}

const KIND_ORDER: readonly RelationshipKind[] = [
  'same-person',
  'partner',
  'blood',
  'adoptive',
  'step',
  'foster',
  'in-law',
  'marriage',
  'none',
]

const LINEAGE: ReadonlySet<ChildRelationship> = new Set(['birth', 'adopted', 'unknown'])

const DEFAULT_LIMIT = 10

/**
 * Every way b is related to a, closest first: shortest path, then partner, blood, adoptive,
 * step, foster and in-law. Blood and adoptive relationships come once for each set of common
 * ancestors, so the child of cousins who married is both a child and a cousin of each parent.
 * Empty when either person isn't in the graph.
 */
export function findRelationships(
  graph: FamilyGraph,
  a: string,
  b: string,
  options: RelationshipOptions = {},
): Relationship[] {
  const target = graph.person(b)
  if (graph.person(a) === undefined || target === undefined) return []
  if (a === b) return [relationship('same person', 'same-person', [a])]

  const limit = Math.max(1, options.limit ?? DEFAULT_LIMIT)
  const finder = new Finder(graph, a, b, target.sex)
  const found = finder.oneStep()
  found.push(
    ...finder.lines(
      found.map((r) => r.path.length),
      limit,
    ),
  )
  if (found.length === 0) return [finder.byMarriage()]
  return found.sort(closestFirst).slice(0, limit)
}

function relationship(
  name: string,
  kind: RelationshipKind,
  path: string[],
  commonAncestors: string[] = [],
): Relationship {
  return { name, kind, commonAncestors, path }
}

function closestFirst(x: Relationship, y: Relationship): number {
  return x.path.length - y.path.length || KIND_ORDER.indexOf(x.kind) - KIND_ORDER.indexOf(y.kind)
}

interface Ancestor {
  generation: number
  /** Nearest first, in the order parents are listed. */
  order: number
}

interface Group extends Line {
  up: number
  down: number
  /** The children of the common ancestors on a's and on b's line; none for a direct line. */
  top?: [string, string]
  ancestors: string[]
}

class Finder {
  private readonly parentCache = new Map<string, Map<string, boolean>>()
  private readonly childCache = new Map<string, Map<string, boolean>>()
  private readonly graph: FamilyGraph
  private readonly a: string
  private readonly b: string
  /** b's, for the words. */
  private readonly sex: GraphPerson['sex']

  constructor(graph: FamilyGraph, a: string, b: string, sex: GraphPerson['sex']) {
    this.graph = graph
    this.a = a
    this.b = b
    this.sex = sex
  }

  // --- Partner, step, foster and in-law ---

  oneStep(): Relationship[] {
    const { graph, a, b } = this
    const found = new Map<string, Relationship>()
    const add = (forms: Forms, kind: RelationshipKind, path: string[] | undefined) => {
      if (path === undefined) return
      const name = word(forms, this.sex)
      const known = found.get(name)
      if (known === undefined || path.length < known.path.length) {
        found.set(name, relationship(name, kind, path))
      }
    }
    const partnersOf = (id: string) =>
      graph.partners(id).flatMap(({ partnerId }) => (partnerId === undefined ? [] : [partnerId]))

    if (partnersOf(a).includes(b)) add(PARTNER, 'partner', [a, b])

    add(STEP_PARENT, 'step', this.stepParent(a, b))
    add(STEP_CHILD, 'step', this.stepParent(b, a)?.reverse())
    const sibling = graph.siblings(a).find((s) => s.personId === b)
    if (sibling?.kind === 'step') add(STEP_SIBLING, 'step', this.stepSibling(a, b))

    for (const link of graph.parents(a)) {
      if (link.personId === b && link.relationship === 'foster')
        add(FOSTER_PARENT, 'foster', [a, b])
    }
    for (const link of graph.children(a)) {
      if (link.personId === b && link.relationship === 'foster') add(FOSTER_CHILD, 'foster', [a, b])
    }
    if (sibling === undefined || sibling.kind === 'step') {
      for (const up of graph.parents(a)) {
        for (const down of graph.children(up.personId)) {
          if (down.personId !== b) continue
          if (up.relationship === 'foster' || down.relationship === 'foster') {
            add(FOSTER_SIBLING, 'foster', [a, up.personId, b])
          }
        }
      }
    }

    for (const partner of partnersOf(a)) {
      if (partner === b) continue
      if (this.parents(partner).has(b) && !this.parents(a).has(b)) {
        add(PARENT_IN_LAW, 'in-law', [a, partner, b])
      }
      const theirs = graph.siblings(partner).find((s) => s.personId === b && s.kind !== 'step')
      const shared = theirs?.sharedParents[0]
      if (shared !== undefined) add(SIBLING_IN_LAW, 'in-law', [a, partner, shared, b])
    }
    for (const child of this.children(a).keys()) {
      if (child !== b && !this.children(a).has(b) && partnersOf(child).includes(b)) {
        add(CHILD_IN_LAW, 'in-law', [a, child, b])
      }
    }
    for (const mine of graph.siblings(a)) {
      const shared = mine.sharedParents[0]
      if (mine.kind === 'step' || shared === undefined || mine.personId === b) continue
      if (partnersOf(mine.personId).includes(b)) {
        add(SIBLING_IN_LAW, 'in-law', [a, shared, mine.personId, b])
      }
    }
    return [...found.values()]
  }

  /** The path from a child to a step-parent: by a step link, or through a parent's partner. */
  private stepParent(child: string, parent: string): string[] | undefined {
    if (this.parents(child).has(parent)) return undefined
    const linked = this.graph
      .parents(child)
      .some((link) => link.personId === parent && link.relationship === 'step')
    if (linked) return [child, parent]
    for (const own of this.parents(child).keys()) {
      if (this.graph.partners(own).some((p) => p.partnerId === parent)) return [child, own, parent]
    }
    return undefined
  }

  private stepSibling(a: string, b: string): string[] | undefined {
    for (const own of this.parents(a).keys()) {
      for (const { partnerId } of this.graph.partners(own)) {
        if (partnerId !== undefined && this.children(partnerId).has(b)) {
          return [a, own, partnerId, b]
        }
      }
    }
    return undefined
  }

  // --- Blood and adoption ---

  /**
   * Relationships through common ancestors. Each ancestor needs a line down to a and another to
   * b that share no one, or it is only reached through a nearer one. Ancestors are tried
   * nearest first, stopping once `limit` relationships are certainly closer than the rest.
   */
  lines(lengths: number[], limit: number): Relationship[] {
    const { a, b } = this
    const fromA = this.ancestors(a)
    const fromB = this.ancestors(b)
    const candidates: { id: string; bound: number; order: number }[] = []
    for (const [id, { generation, order }] of fromA) {
      const other = fromB.get(id)
      if (other !== undefined) candidates.push({ id, bound: generation + other.generation, order })
    }
    candidates.sort((x, y) => x.bound - y.bound || x.order - y.order)

    const known = [...lengths].sort((x, y) => x - y)
    const groups: Group[] = []
    for (const candidate of candidates) {
      const enough = known[limit - 1]
      if (enough !== undefined && candidate.bound + 1 > enough) break
      const group = this.line(candidate.id, fromA, fromB)
      if (group === undefined) continue
      const couple = groups.find(
        (g) =>
          g.top !== undefined &&
          g.up === group.up &&
          g.down === group.down &&
          g.adopted === group.adopted &&
          g.top.every((child) => this.parents(child).has(candidate.id)),
      )
      if (couple) {
        couple.ancestors.push(candidate.id)
        continue
      }
      groups.push(group)
      known.push(group.path.length)
      known.sort((x, y) => x - y)
    }
    return groups.map((group) => this.named(group))
  }

  private line(
    ancestor: string,
    fromA: Map<string, Ancestor>,
    fromB: Map<string, Ancestor>,
  ): Group | undefined {
    const { a, b } = this
    const children = (id: string): Descent[] =>
      [...this.children(id)].map(([personId, adopted]) => ({ personId, adopted }))
    const allowed = (id: string) => fromA.has(id) || fromB.has(id)

    if (ancestor === a || ancestor === b) {
      const [line] = disjointLines(ancestor, [ancestor === a ? b : a], children, allowed) ?? []
      if (line === undefined) return undefined
      const generations = line.path.length - 1
      return {
        path: ancestor === a ? line.path : [...line.path].reverse(),
        adopted: line.adopted,
        up: ancestor === a ? 0 : generations,
        down: ancestor === a ? generations : 0,
        ancestors: [ancestor],
      }
    }

    // A quick check first: some child of theirs leads to a, and another to b.
    const below = [...this.children(ancestor).keys()]
    const towardsB = below.filter((child) => fromB.has(child))
    const possible = below.some(
      (child) => fromA.has(child) && towardsB.some((other) => other !== child),
    )
    if (!possible) return undefined

    const [toA, toB] = disjointLines(ancestor, [a, b], children, allowed) ?? []
    if (toA === undefined || toB === undefined) return undefined
    return {
      path: [...toA.path].reverse().concat(toB.path.slice(1)),
      adopted: toA.adopted || toB.adopted,
      up: toA.path.length - 1,
      down: toB.path.length - 1,
      top: [toA.path[1] ?? a, toB.path[1] ?? b],
      ancestors: [ancestor],
    }
  }

  private named(group: Group): Relationship {
    const { up, down, adopted, top, ancestors } = group
    let half = false
    const [only] = ancestors
    if (top !== undefined && ancestors.length === 1 && !adopted) {
      const [x, y] = top
      const families = (id: string) => new Set(this.graph.parents(id).map((l) => l.familyId))
      const fromX = families(x)
      const sameFamily = [...families(y)].some((family) => fromX.has(family))
      const otherParent = (id: string) => [...this.parents(id).keys()].some((p) => p !== only)
      half = !sameFamily || otherParent(x) || otherParent(y)
    }
    const name = bloodName({ up, down, half, adoptive: adopted }, this.sex)
    return relationship(name, adopted ? 'adoptive' : 'blood', group.path, ancestors)
  }

  /** a's or b's ancestors and the person themselves, nearest first. */
  private ancestors(start: string): Map<string, Ancestor> {
    const found = new Map([[start, { generation: 0, order: 0 }]])
    const queue = [start]
    for (let index = 0; index < queue.length; index++) {
      const id = queue[index] ?? ''
      const generation = (found.get(id)?.generation ?? 0) + 1
      for (const parent of this.parents(id).keys()) {
        if (found.has(parent)) continue
        found.set(parent, { generation, order: found.size })
        queue.push(parent)
      }
    }
    return found
  }

  // --- By marriage ---

  /** The shortest path through any links at all, or none. */
  byMarriage(): Relationship {
    const { graph, a, b } = this
    const previous = new Map([[a, a]])
    const queue = [a]
    for (let index = 0; index < queue.length; index++) {
      const id = queue[index] ?? ''
      const next = [
        ...graph.parents(id).map((link) => link.personId),
        ...graph.children(id).map((link) => link.personId),
        ...graph
          .partners(id)
          .flatMap(({ partnerId }) => (partnerId === undefined ? [] : [partnerId])),
      ]
      for (const person of next) {
        if (previous.has(person)) continue
        previous.set(person, id)
        if (person === b) {
          const path = [b]
          for (let at = id; at !== a; at = previous.get(at) ?? a) path.push(at)
          path.push(a)
          return relationship('related by marriage', 'marriage', path.reverse())
        }
        queue.push(person)
      }
    }
    return relationship('no relationship found', 'none', [])
  }

  // --- Lineage links ---

  /** Parents by birth, adoption or a link of unknown type; true for those by adoption only. */
  private parents(id: string): Map<string, boolean> {
    return this.cached(this.parentCache, id, () => this.graph.parents(id))
  }

  private children(id: string): Map<string, boolean> {
    return this.cached(this.childCache, id, () => this.graph.children(id))
  }

  private cached(
    cache: Map<string, Map<string, boolean>>,
    id: string,
    links: () => { personId: string; relationship: ChildRelationship }[],
  ): Map<string, boolean> {
    let found = cache.get(id)
    if (found === undefined) {
      found = new Map()
      for (const { personId, relationship } of links()) {
        if (!LINEAGE.has(relationship)) continue
        const adopted = relationship === 'adopted'
        found.set(personId, (found.get(personId) ?? true) && adopted)
      }
      cache.set(id, found)
    }
    return found
  }
}
