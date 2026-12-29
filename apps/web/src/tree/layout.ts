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
/**
 * How few and how many generations a member can choose each way (#160): at least the parents,
 * and the person alone below.
 */
export const GENERATION_LIMITS = {
  up: { min: 1, max: MAX_GENERATIONS },
  down: { min: 0, max: MAX_GENERATIONS },
} as const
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

/** In Whole family (#157), a relative is any other blood relative: a sibling, aunt or cousin. */
export type BoxRole = 'focus' | 'ancestor' | 'partner' | 'descendant' | 'relative'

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

/** The line between two partners, or between the placeholders for parents not recorded. */
export interface PartnersConnector {
  kind: 'partners'
  /** Absent for the placeholders of someone with no parent family. */
  familyId?: string
  /** The person whose partner this is, or the first parent. */
  from: string
  to: string
  /**
   * For partners with others between them in the row: how far below the boxes the line runs,
   * 1 nearest. Absent for a straight line between them.
   */
  below?: number
}

/** A child, and how they are linked to each parent of the family, in the parents' order. */
export interface ChildOfFamily {
  key: string
  /** Unknown for a placeholder. */
  relationships: ChildRelationship[]
}

/**
 * A family's line to its children (#154): it drops from the middle of the parents' line, or
 * from a lone parent's box, to a bar over the children, and each child hangs from the bar.
 */
export interface ChildrenConnector {
  kind: 'children'
  /** Absent for the placeholders of someone with no parent family. */
  familyId?: string
  /** One or two parents' boxes, left to right. */
  parents: string[]
  /** Where the line drops, in box widths: between two parents, or at a lone parent. */
  x: number
  /** The parents' line runs below the boxes this far, as on their partners connector. */
  below?: number
  /** Left to right. */
  children: ChildOfFamily[]
}

export type Connector = PartnersConnector | ChildrenConnector

/**
 * Children left out of Whole family because they would sit between a direct-line couple (ADR
 * 0013, #157). Marked where their family's line would drop, so the drawing can show that there
 * are more; centering the tree on a parent shows them.
 */
export interface HiddenChildren {
  familyId: string
  /** One or two parents' boxes, left to right. */
  parents: string[]
  /** Where the line would drop: between two parents, or at a lone parent. */
  x: number
  /** The parents' line runs below the boxes this far, as on their partners connector. */
  below?: number
  /** How many children are left out. */
  count: number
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
  /** Always empty in the hourglass. */
  hidden: HiddenChildren[]
  parentChoices: ParentChoice[]
  /** The edges of the boxes: left and right in box widths, top and bottom as generations. */
  bounds: { left: number; right: number; top: number; bottom: number }
}

export interface ChildOf {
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
  /** How this person is linked to the parents above them, by parent's person ID. */
  relationships: ChildOf['relationships']
  childKey: string | undefined
  parents: UpNode[]
  width: number
  x: number
}

// --- Descendants: each person with their partners, and each family's children below. ---

/*
 * A descendant's block holds them, their partners and every family's children below (#154).
 * With two or more partners, the first sits on the left and the rest on the right, in order;
 * with one, on the right. Families' children sit in the same order: the left partner's, then
 * those with only this person recorded as a parent, then each right partner's. Each family's
 * line drops between the person and that partner, or from the person's own box, to a point
 * over that family's own children, so families' lines never run along the same stretch.
 */

export interface DownFamily {
  family: TreeGraphFamily
  partner: { personId: string; key: string; x: number; below?: number } | undefined
  children: DownNode[]
  /** Each child's links to the person and to the partner. */
  links: { person: ChildRelationship; partner: ChildRelationship }[]
  /** Children left out on a row that stops to keep a couple together (#157). */
  hidden: number
  /** Where the family's children start, and where its line drops, from the block's left. */
  childrenLeft: number
  drop: number
}

export interface DownNode {
  key: string
  personId: string
  /** In the order their boxes and children are placed, left to right. */
  families: DownFamily[]
  /** The person's own position, from the block's left. */
  x: number
  width: number
}

/**
 * The family shown above a person: the chosen one, else the first all-birth, else the first.
 * Someone who is a child in several is added to `choices`.
 */
export function parentFamily(
  index: TreeIndex,
  personId: string,
  chosen: Readonly<Record<string, string>>,
  choices: ParentChoice[],
): ChildOf | undefined {
  const families = index.asChild.get(personId) ?? []
  const choice = chosen[personId]
  const shown =
    families.find(({ family }) => family.id === choice) ??
    families.find(({ family, relationships }) =>
      family.partners.every((partner) => (relationships?.[partner] ?? 'birth') === 'birth'),
    ) ??
    families[0]
  if (shown && families.length > 1) {
    choices.push({
      personId,
      shown: shown.family.id,
      others: families.filter((each) => each !== shown).map(({ family }) => family.id),
    })
  }
  return shown
}

/**
 * A person's block, down to the row `last`. On that row they're shown alone, unless `cut` says
 * the row stops there to keep a couple together (#157): then their partners are shown too, and
 * each family's children are counted as left out.
 */
export function buildDown(
  index: TreeIndex,
  personId: string,
  key: string,
  generation: number,
  last: number,
  cut = false,
): DownNode {
  const node: DownNode = { key, personId, families: [], x: 0.5, width: 1 }
  const showChildren = generation < last
  if (!showChildren && !cut) return node
  const partnered: DownFamily[] = []
  const lone: DownFamily[] = []
  ;(index.asPartner.get(personId) ?? []).forEach((family, familyIndex) => {
    const partnerId = family.partners.find(
      (partner) => partner !== personId && index.people.has(partner),
    )
    const seen = new Set<string>()
    const shown = family.children.filter((child) => {
      if (seen.has(child.personId) || !index.people.has(child.personId)) return false
      seen.add(child.personId)
      return true
    })
    // A family with only this person in it shows nothing.
    if (partnerId === undefined && shown.length === 0) return
    const children = showChildren
      ? shown.map((child, childIndex) =>
          buildDown(
            index,
            child.personId,
            `d:${key}.${String(familyIndex)}.${String(childIndex)}`,
            generation + 1,
            last,
            cut,
          ),
        )
      : []
    const links = shown.map(({ relationships }) => ({
      person: relationships?.[personId] ?? 'birth',
      partner: partnerId === undefined ? 'birth' : (relationships?.[partnerId] ?? 'birth'),
    }))
    const entry: DownFamily = {
      family,
      partner:
        partnerId === undefined
          ? undefined
          : { personId: partnerId, key: `p:${key}.${String(familyIndex)}`, x: 0 },
      children,
      links,
      hidden: showChildren ? 0 : shown.length,
      childrenLeft: 0,
      drop: 0,
    }
    ;(partnerId === undefined ? lone : partnered).push(entry)
  })

  const left = partnered.length >= 2 ? partnered[0] : undefined
  const right = partnered.length >= 2 ? partnered.slice(1) : partnered
  const families = [...(left ? [left] : []), ...lone, ...right]
  const widthOf = (family: DownFamily) =>
    family.children.reduce((sum, child) => sum + child.width, 0)
  const hasChildren = (family: DownFamily) => family.children.length > 0

  // Every family's children side by side, in order, before any are moved apart.
  let cursor = 0
  for (const family of families) {
    family.childrenLeft = cursor
    cursor += widthOf(family)
  }

  // The person sits over the children with only them as a parent; else just right of the
  // left partner's children; else, with one partner, the couple is centered over theirs.
  const loneWidth = lone.reduce((sum, family) => sum + widthOf(family), 0)
  const firstRight = right[0]
  let x = 0
  if (loneWidth > 0) x = (lone[0]?.childrenLeft ?? 0) + loneWidth / 2
  else if (left && hasChildren(left)) x = left.childrenLeft + widthOf(left)
  else if (firstRight && hasChildren(firstRight)) {
    x = firstRight.childrenLeft + widthOf(firstRight) / 2 - 0.5
  }
  for (const family of lone) family.drop = x

  if (left?.partner) {
    if (hasChildren(left)) {
      // Over the left family's children, and halfway between the couple.
      left.drop = Math.min(x - 0.5, left.childrenLeft + widthOf(left) - 0.5)
      left.partner.x = 2 * left.drop - x
    } else {
      left.partner.x = x - 1
      left.drop = x - 0.5
    }
  }

  // To the right, each partner goes past the last. The first is joined straight to the
  // person; later ones by a line below the boxes between. A family's children move right
  // when its line would otherwise drop beyond them.
  let shift = 0
  let previous = x
  right.forEach((family, position) => {
    const partner = family.partner
    if (!partner) return
    family.childrenLeft += shift
    if (hasChildren(family)) {
      const first = family.childrenLeft + 0.5
      const last = family.childrenLeft + widthOf(family) - 0.5
      const drop = Math.max(previous + 0.5, first)
      if (drop > last) {
        shift += drop - first
        family.childrenLeft += drop - first
      }
      family.drop = drop
      partner.x = position === 0 ? 2 * drop - x : drop + 0.5
    } else {
      partner.x = previous + 1
      family.drop = previous + 0.5
    }
    if (position > 0) partner.below = position
    previous = partner.x
  })

  // Measure the block from its leftmost edge, of a box or of a family's children.
  const edges = [x, ...partnered.map((family) => family.partner?.x ?? x)]
  const withChildren = families.filter(hasChildren)
  const leftEdge = Math.min(
    ...edges.map((each) => each - 0.5),
    ...withChildren.map((family) => family.childrenLeft),
  )
  const rightEdge = Math.max(
    ...edges.map((each) => each + 0.5),
    ...withChildren.map((family) => family.childrenLeft + widthOf(family)),
  )
  for (const family of families) {
    family.childrenLeft -= leftEdge
    family.drop -= leftEdge
    if (family.partner) family.partner.x -= leftEdge
  }
  node.x = x - leftEdge
  node.width = rightEdge - leftEdge
  node.families = families
  return node
}

/** Where placed boxes and lines go. */
export interface Sink {
  people: Omit<PersonBox, 'repeated'>[]
  lines: Connector[]
  hidden: HiddenChildren[]
}

/**
 * Places a person's block from `left`, with its lines; returns the person's own x. The person
 * has the role `self`, and everyone below them in it `nested`.
 */
export function placeDown(
  node: DownNode,
  left: number,
  generation: number,
  roles: { self: BoxRole; nested: BoxRole },
  sink: Sink,
): number {
  const { people, lines } = sink
  const x = left + node.x
  people.push({
    kind: 'person',
    key: node.key,
    personId: node.personId,
    role: roles.self,
    x,
    generation,
  })
  for (const { family, partner, children, links, hidden, childrenLeft, drop } of node.families) {
    const below = partner?.below === undefined ? {} : { below: partner.below }
    if (partner) {
      const partnerX = left + partner.x
      people.push({
        kind: 'person',
        key: partner.key,
        personId: partner.personId,
        role: 'partner',
        x: partnerX,
        generation,
      })
      lines.push({
        kind: 'partners',
        familyId: family.id,
        from: node.key,
        to: partner.key,
        ...below,
      })
    }
    let childLeft = left + childrenLeft
    for (const child of children) {
      placeDown(
        child,
        childLeft,
        generation + 1,
        { self: roles.nested, nested: roles.nested },
        sink,
      )
      childLeft += child.width
    }
    const partnerFirst = partner !== undefined && partner.x < node.x
    const parents = partner
      ? partnerFirst
        ? [partner.key, node.key]
        : [node.key, partner.key]
      : [node.key]
    if (children.length === 0) {
      if (hidden > 0) {
        sink.hidden.push({ familyId: family.id, parents, x: left + drop, ...below, count: hidden })
      }
      continue
    }
    lines.push({
      kind: 'children',
      familyId: family.id,
      parents,
      x: left + drop,
      ...below,
      children: children.map((child, position) => {
        const link = links[position] ?? { person: 'birth', partner: 'birth' }
        return {
          key: child.key,
          relationships: partner
            ? partnerFirst
              ? [link.partner, link.person]
              : [link.person, link.partner]
            : [link.person],
        }
      }),
    })
  }
  return x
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

  function buildUp(personId: string, key: string, depth: number): UpNode {
    const node: UpNode = {
      key,
      personId,
      familyId: undefined,
      relationships: undefined,
      childKey: undefined,
      parents: [],
      width: 1,
      x: 0,
    }
    if (depth >= up) return node
    const above = parentFamily(index, personId, chosen, parentChoices)
    const missingParent = (slot: number): UpNode => ({
      key: `m:${key}.${String(slot)}`,
      personId: undefined,
      familyId: above?.family.id,
      relationships: undefined,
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
    node.relationships = above?.relationships
    node.width = node.parents.reduce((sum, parent) => sum + parent.width, 0)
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
    const [first, second] = node.parents
    if (first && second) {
      // Both parents, or their placeholders, are joined, and one line drops to the child.
      const familyId = node.familyId === undefined ? {} : { familyId: node.familyId }
      connectors.push({ kind: 'partners', ...familyId, from: first.key, to: second.key })
      connectors.push({
        kind: 'children',
        ...familyId,
        parents: [first.key, second.key],
        x: node.x - shift,
        children: [
          {
            key: node.key,
            relationships: node.parents.map((parent) =>
              parent.personId === undefined
                ? 'unknown'
                : (node.relationships?.[parent.personId] ?? 'birth'),
            ),
          },
        ],
      })
    }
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

  const upTree = buildUp(focusId, FOCUS_KEY, 0)
  placeUp(upTree, 0)
  emitUp(upTree, 0, upTree.x)

  const downTree = buildDown(index, focusId, FOCUS_KEY, 0, down)
  const ancestorCount = people.length
  const downLines: Connector[] = []
  const focusX = placeDown(
    downTree,
    0,
    0,
    { self: 'focus', nested: 'descendant' },
    { people, lines: downLines, hidden: [] },
  )
  for (let position = ancestorCount; position < people.length; position += 1) {
    const box = people[position]
    if (box) box.x -= focusX
  }
  for (const line of downLines) {
    if (line.kind === 'children') line.x -= focusX
    connectors.push(line)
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
    hidden: [],
    parentChoices,
    bounds: {
      left: Math.min(...xs) - 0.5,
      right: Math.max(...xs) + 0.5,
      top: Math.min(...rows),
      bottom: Math.max(...rows),
    },
  }
}
