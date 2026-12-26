import type { ChildRelationship, TreeGraph, TreeGraphFamily } from '@dendrogeny/domain'

/**
 * Where every box and line in the tree view goes (ADR 0010, #84): an hourglass, with the focus
 * person and their partners in the middle row, ancestors above and descendants below. Pure
 * functions with no React or DOM, so the drawing (#85) only turns positions into pixels.
 *
 * Positions are in box widths, with the focus person at x = 0; each generation is a row,
 * ancestors negative. Boxes in a row are always at least 1 apart: every subtree gets a block
 * of its own, side by side, which wastes a little space in uneven trees but can't overlap.
 */

export const DEFAULT_UP = 3
export const DEFAULT_DOWN = 2
/** The most generations either way, so a mistaken option can't build millions of boxes. */
export const MAX_GENERATIONS = 10
/** The key of the focus person's box in every layout. */
export const FOCUS_KEY = 'focus'

export interface LayoutOptions {
  /** Generations of ancestors; 3 by default. */
  up?: number
  /** Generations of descendants; 2 by default. */
  down?: number
  /** The family to show above a person who is a child in several, by person ID. */
  parentFamilies?: Readonly<Record<string, string>>
}

export type BoxRole = 'focus' | 'ancestor' | 'partner' | 'descendant'

interface Placed {
  /** Unique within the layout, and the same for the same place in the same tree. */
  key: string
  x: number
  generation: number
}

export interface PersonBox extends Placed {
  kind: 'person'
  personId: string
  role: BoxRole
  /** The person appears more than once, as when cousins marry. */
  repeated: boolean
}

/** A parent who isn't recorded, above someone in the focus person's line. */
export interface MissingParentBox extends Placed {
  kind: 'missing-parent'
  /** The box of the child whose parent this is. */
  childKey: string
  /** The family with one parent missing; absent when the child has no parent family. */
  familyId?: string
}

export type LayoutBox = PersonBox | MissingParentBox

export type Connector =
  | { kind: 'partners'; familyId: string; from: string; to: string }
  | {
      kind: 'child'
      /** Absent for a missing parent of someone with no parent family. */
      familyId?: string
      parent: string
      child: string
      /** The child's relationship to this parent; unknown for a missing parent. */
      relationship: ChildRelationship
    }

/** Someone who is a child in several families: the one shown above them, and the others. */
export interface ParentChoice {
  personId: string
  shown: string
  others: string[]
}

export interface TreeLayout {
  boxes: LayoutBox[]
  connectors: Connector[]
  parentChoices: ParentChoice[]
  /** The edges of the boxes: left and right in box widths, top and bottom as generations. */
  bounds: { left: number; right: number; top: number; bottom: number }
}

interface ChildOf {
  family: TreeGraphFamily
  relationships: Readonly<Partial<Record<string, ChildRelationship>>> | undefined
}

/** Lookups built once per graph, so each layout only walks what it shows. */
export interface TreeIndex {
  readonly people: ReadonlySet<string>
  /** The families a person is a child of, in file order. */
  readonly asChild: ReadonlyMap<string, readonly ChildOf[]>
  /** The families a person is a partner in, by marriage year when known, then file order. */
  readonly asPartner: ReadonlyMap<string, readonly TreeGraphFamily[]>
}

export function indexTree(graph: TreeGraph): TreeIndex {
  const people = new Set(graph.people.map((person) => person.id))
  const asChild = new Map<string, ChildOf[]>()
  const asPartner = new Map<string, TreeGraphFamily[]>()
  const fileOrder = new Map<TreeGraphFamily, number>()

  graph.families.forEach((family, position) => {
    fileOrder.set(family, position)
    for (const partner of new Set(family.partners)) {
      if (people.has(partner)) push(asPartner, partner, family)
    }
    const seen = new Set<string>()
    for (const child of family.children) {
      if (seen.has(child.personId) || !people.has(child.personId)) continue
      seen.add(child.personId)
      push(asChild, child.personId, { family, relationships: child.relationships })
    }
  })

  const order = (family: TreeGraphFamily) => fileOrder.get(family) ?? 0
  for (const families of asPartner.values()) {
    families.sort((a, b) => {
      if (a.year !== undefined && b.year !== undefined && a.year !== b.year) return a.year - b.year
      if (a.year !== undefined && b.year === undefined) return -1
      if (a.year === undefined && b.year !== undefined) return 1
      return order(a) - order(b)
    })
  }
  return { people, asChild, asPartner }
}

function push<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

const generations = (value: number | undefined, fallback: number) =>
  Math.min(MAX_GENERATIONS, Math.max(0, Math.floor(value ?? fallback)))

// --- Ancestors: a pedigree above the focus person. ---

interface UpNode {
  key: string
  /** Undefined for a missing parent. */
  personId: string | undefined
  familyId: string | undefined
  childKey: string | undefined
  parents: UpNode[]
  width: number
  x: number
}

// --- Descendants: each person with their partners, and each family's children below. ---

interface DownFamily {
  family: TreeGraphFamily
  partner: { personId: string; key: string } | undefined
  children: DownNode[]
}

interface DownNode {
  key: string
  personId: string
  families: DownFamily[]
  width: number
  coupleWidth: number
  childrenWidth: number
}

/** The layout around `focusId`, or undefined when the tree has no such person. */
export function layoutTree(
  index: TreeIndex,
  focusId: string,
  options: LayoutOptions = {},
): TreeLayout | undefined {
  if (!index.people.has(focusId)) return undefined
  const up = generations(options.up, DEFAULT_UP)
  const down = generations(options.down, DEFAULT_DOWN)
  const chosen = options.parentFamilies ?? {}

  const people: Omit<PersonBox, 'repeated'>[] = []
  const missing: MissingParentBox[] = []
  const connectors: Connector[] = []
  const parentChoices: ParentChoice[] = []

  /** The family shown above a person: the chosen one, else the first all-birth, else the first. */
  function parentFamily(personId: string): ChildOf | undefined {
    const families = index.asChild.get(personId) ?? []
    const choice = chosen[personId]
    const shown =
      families.find(({ family }) => family.id === choice) ??
      families.find(({ family, relationships }) =>
        family.partners.every((partner) => (relationships?.[partner] ?? 'birth') === 'birth'),
      ) ??
      families[0]
    if (shown && families.length > 1) {
      parentChoices.push({
        personId,
        shown: shown.family.id,
        others: families.filter((each) => each !== shown).map(({ family }) => family.id),
      })
    }
    return shown
  }

  function buildUp(personId: string, key: string, depth: number): UpNode {
    const node: UpNode = {
      key,
      personId,
      familyId: undefined,
      childKey: undefined,
      parents: [],
      width: 1,
      x: 0,
    }
    if (depth >= up) return node
    const above = parentFamily(personId)
    const missingParent = (slot: number): UpNode => ({
      key: `m:${key}.${String(slot)}`,
      personId: undefined,
      familyId: above?.family.id,
      childKey: key,
      parents: [],
      width: 1,
      x: 0,
    })
    const known = above ? above.family.partners.filter((partner) => index.people.has(partner)) : []
    node.parents = [0, 1].map((slot) => {
      const parent = known[slot]
      return parent === undefined
        ? missingParent(slot)
        : buildUp(parent, `a:${key}.${String(slot)}`, depth + 1)
    })
    node.familyId = above?.family.id
    node.width = node.parents.reduce((sum, parent) => sum + parent.width, 0)

    for (const parent of node.parents) {
      connectors.push({
        kind: 'child',
        ...(above && { familyId: above.family.id }),
        parent: parent.key,
        child: key,
        relationship:
          parent.personId === undefined
            ? 'unknown'
            : (above?.relationships?.[parent.personId] ?? 'birth'),
      })
    }
    const [first, second] = node.parents
    if (above && first?.personId !== undefined && second?.personId !== undefined) {
      connectors.push({
        kind: 'partners',
        familyId: above.family.id,
        from: first.key,
        to: second.key,
      })
    }
    return node
  }

  function placeUp(node: UpNode, left: number): void {
    if (node.parents.length === 0) {
      node.x = left + 0.5
      return
    }
    let next = left
    for (const parent of node.parents) {
      placeUp(parent, next)
      next += parent.width
    }
    const first = node.parents[0]
    const last = node.parents[node.parents.length - 1]
    node.x = ((first?.x ?? 0) + (last?.x ?? 0)) / 2
  }

  function emitUp(node: UpNode, generation: number, shift: number): void {
    for (const parent of node.parents) {
      const x = parent.x - shift
      if (parent.personId === undefined) {
        missing.push({
          kind: 'missing-parent',
          key: parent.key,
          x,
          generation: generation - 1,
          childKey: node.key,
          ...(parent.familyId !== undefined && { familyId: parent.familyId }),
        })
      } else {
        people.push({
          kind: 'person',
          key: parent.key,
          personId: parent.personId,
          role: 'ancestor',
          x,
          generation: generation - 1,
        })
        emitUp(parent, generation - 1, shift)
      }
    }
  }

  function buildDown(personId: string, key: string, generation: number): DownNode {
    const node: DownNode = {
      key,
      personId,
      families: [],
      width: 1,
      coupleWidth: 1,
      childrenWidth: 0,
    }
    if (generation >= down) return node
    ;(index.asPartner.get(personId) ?? []).forEach((family, familyIndex) => {
      const partnerId = family.partners.find(
        (partner) => partner !== personId && index.people.has(partner),
      )
      const partner =
        partnerId === undefined
          ? undefined
          : { personId: partnerId, key: `p:${key}.${String(familyIndex)}` }
      const seen = new Set<string>()
      const children = family.children
        .filter((child) => {
          if (seen.has(child.personId) || !index.people.has(child.personId)) return false
          seen.add(child.personId)
          return true
        })
        .map((child, childIndex) =>
          buildDown(
            child.personId,
            `d:${key}.${String(familyIndex)}.${String(childIndex)}`,
            generation + 1,
          ),
        )
      // A family with only this person in it shows nothing.
      if (!partner && children.length === 0) return
      node.families.push({ family, partner, children })
      for (const child of children) {
        const relationships = family.children.find(
          (each) => each.personId === child.personId,
        )?.relationships
        for (const parent of [{ personId, key }, ...(partner ? [partner] : [])]) {
          connectors.push({
            kind: 'child',
            familyId: family.id,
            parent: parent.key,
            child: child.key,
            relationship: relationships?.[parent.personId] ?? 'birth',
          })
        }
      }
      if (partner) {
        connectors.push({ kind: 'partners', familyId: family.id, from: key, to: partner.key })
      }
    })
    node.coupleWidth = 1 + node.families.filter((each) => each.partner).length
    node.childrenWidth = node.families
      .flatMap((each) => each.children)
      .reduce((sum, child) => sum + child.width, 0)
    node.width = Math.max(node.coupleWidth, node.childrenWidth)
    return node
  }

  /** Places a descendant's block from `left`; returns the person's own x. */
  function placeDown(node: DownNode, left: number, generation: number, role: BoxRole): number {
    const coupleLeft = left + (node.width - node.coupleWidth) / 2
    const x = coupleLeft + 0.5
    people.push({ kind: 'person', key: node.key, personId: node.personId, role, x, generation })
    let partnerX = x
    let childLeft = left + (node.width - node.childrenWidth) / 2
    for (const { partner, children } of node.families) {
      if (partner) {
        partnerX += 1
        people.push({
          kind: 'person',
          key: partner.key,
          personId: partner.personId,
          role: 'partner',
          x: partnerX,
          generation,
        })
      }
      for (const child of children) {
        placeDown(child, childLeft, generation + 1, 'descendant')
        childLeft += child.width
      }
    }
    return x
  }

  const upTree = buildUp(focusId, FOCUS_KEY, 0)
  placeUp(upTree, 0)
  emitUp(upTree, 0, upTree.x)

  const downTree = buildDown(focusId, FOCUS_KEY, 0)
  const ancestorCount = people.length
  const focusX = placeDown(downTree, 0, 0, 'focus')
  for (let position = ancestorCount; position < people.length; position += 1) {
    const box = people[position]
    if (box) box.x -= focusX
  }

  const appearances = new Map<string, number>()
  for (const box of people) appearances.set(box.personId, (appearances.get(box.personId) ?? 0) + 1)
  const boxes: LayoutBox[] = [
    ...people.map((box) => ({ ...box, repeated: (appearances.get(box.personId) ?? 0) > 1 })),
    ...missing,
  ]

  const xs = boxes.map((box) => box.x)
  const rows = boxes.map((box) => box.generation)
  return {
    boxes,
    connectors,
    parentChoices,
    bounds: {
      left: Math.min(...xs) - 0.5,
      right: Math.max(...xs) + 0.5,
      top: Math.min(...rows),
      bottom: Math.max(...rows),
    },
  }
}
