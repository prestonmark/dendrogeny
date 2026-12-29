import type { ChildRelationship, TreeGraphFamily } from '@dendrogeny/domain'
import {
  buildDown,
  FOCUS_KEY,
  parentFamily,
  placeDown,
  type BoxRole,
  type ChildrenConnector,
  type Connector,
  type HiddenChildren,
  type LayoutBox,
  type LayoutOptions,
  type MissingParentBox,
  type ParentChoice,
  type PersonBox,
  type Sink,
  type TreeIndex,
  type TreeLayout,
} from './layout.ts'

/**
 * Whole family (ADR 0013, #157): the person's blood relatives within a number of generations,
 * each with their partners. Pure functions, as the hourglass's are (#84), returning the same
 * boxes and lines, so the drawing, keyboard and outline work for both views.
 *
 * The chart grows out from the person along their direct line. At each step a direct-line
 * person sits at the end of their brothers and sisters nearest their partner, so every
 * direct-line couple sits side by side with nobody between. Each side of the family goes on its
 * own side: the father's relatives to his left, the mother's to her right, and the same for each
 * ancestor couple above. Relatives who would have to sit between a direct-line couple, such as a
 * grandmother's children by a later marriage, are shown only down to the row above the couple,
 * and their children are counted in `hidden` so the drawing can show there are more.
 *
 * Pieces of the chart are built separately and then pushed together, row by row, as close as
 * they can go without boxes overlapping or lines of different families sharing a stretch.
 */

export const FAMILY_DEFAULT_UP = 2
export const FAMILY_DEFAULT_DOWN = 2
/** About third cousins; beyond that the chart is too wide to read (ADR 0013). */
export const FAMILY_MAX_GENERATIONS = 4

/** Space kept between the lines of different families running below the same row. */
const LINE_GAP = 0.5

const generations = (value: number | undefined, fallback: number) =>
  Math.min(FAMILY_MAX_GENERATIONS, Math.max(0, Math.floor(value ?? fallback)))

type Span = [number, number]

/** Part of the chart: boxes and lines, and how far it reaches in each row. */
interface Piece {
  people: Omit<PersonBox, 'repeated'>[]
  missing: MissingParentBox[]
  lines: Connector[]
  hidden: HiddenChildren[]
  /** Per row, the first and last box centers. */
  rows: Map<number, Span>
  /** Per row, how far the lines to the row below reach each way. */
  gaps: Map<number, Span>
}

function emptyPiece(): Piece {
  return { people: [], missing: [], lines: [], hidden: [], rows: new Map(), gaps: new Map() }
}

function widen(spans: Map<number, Span>, row: number, from: number, to: number): void {
  const span = spans.get(row)
  if (span) {
    span[0] = Math.min(span[0], from)
    span[1] = Math.max(span[1], to)
  } else {
    spans.set(row, [Math.min(from, to), Math.max(from, to)])
  }
}

function addBox(piece: Piece, box: Omit<PersonBox, 'repeated'> | MissingParentBox): void {
  if (box.kind === 'person') piece.people.push(box)
  else piece.missing.push(box)
  widen(piece.rows, box.generation, box.x, box.x)
}

/** Adds a family's line to its children, below the parents' row. */
function addChildren(
  piece: Piece,
  line: ChildrenConnector,
  generation: number,
  childXs: number[],
): void {
  piece.lines.push(line)
  widen(piece.gaps, generation, Math.min(line.x, ...childXs), Math.max(line.x, ...childXs))
}

function addHidden(piece: Piece, marker: HiddenChildren, generation: number): void {
  piece.hidden.push(marker)
  widen(piece.gaps, generation, marker.x, marker.x)
}

/** The boxes and lines placed in a sink, as a piece. */
function pieceFrom(sink: Sink): Piece {
  const piece = emptyPiece()
  const boxes = new Map(sink.people.map((box) => [box.key, box]))
  const rowOf = (key: string | undefined) => boxes.get(key ?? '')?.generation ?? 0
  for (const box of sink.people) addBox(piece, box)
  for (const line of sink.lines) {
    if (line.kind === 'children') {
      const childXs = line.children.map((child) => boxes.get(child.key)?.x ?? line.x)
      addChildren(piece, line, rowOf(line.parents[0]), childXs)
    } else {
      piece.lines.push(line)
    }
  }
  for (const marker of sink.hidden) addHidden(piece, marker, rowOf(marker.parents[0]))
  return piece
}

function shift(piece: Piece, by: number): void {
  if (by === 0) return
  for (const box of piece.people) box.x += by
  for (const box of piece.missing) box.x += by
  for (const line of piece.lines) if (line.kind === 'children') line.x += by
  for (const marker of piece.hidden) marker.x += by
  for (const spans of [piece.rows, piece.gaps]) {
    for (const span of spans.values()) {
      span[0] += by
      span[1] += by
    }
  }
}

function merge(into: Piece, from: Piece): void {
  into.people.push(...from.people)
  into.missing.push(...from.missing)
  into.lines.push(...from.lines)
  into.hidden.push(...from.hidden)
  for (const [row, [first, last]] of from.rows) widen(into.rows, row, first, last)
  for (const [row, [first, last]] of from.gaps) widen(into.gaps, row, first, last)
}

/**
 * How far `right` must move right to sit clear of `left` in every row they share: boxes at least
 * one apart, and lines below a row a gap apart. Negative when it could move left; -Infinity
 * when they share no row.
 */
function clearance(left: Piece, right: Piece): number {
  let need = -Infinity
  for (const [row, [, last]] of left.rows) {
    const span = right.rows.get(row)
    if (span) need = Math.max(need, last + 1 - span[0])
  }
  for (const [row, [, last]] of left.gaps) {
    const span = right.gaps.get(row)
    if (span) need = Math.max(need, last + LINE_GAP - span[0])
  }
  return need
}

/**
 * Puts pieces side by side, left to right, each as close as it can go, and no further left than
 * `least` says; gives each one's shift.
 */
function pack(
  pieces: Piece[],
  least: (piece: Piece, position: number, before: Piece) => number = () => -Infinity,
): { piece: Piece; offsets: number[] } {
  const all = emptyPiece()
  const offsets: number[] = []
  for (const [position, piece] of pieces.entries()) {
    let by = 0
    if (position > 0) {
      by = Math.max(clearance(all, piece), least(piece, position, all))
      if (!Number.isFinite(by)) by = 0
    }
    shift(piece, by)
    merge(all, piece)
    offsets.push(by)
  }
  return { piece: all, offsets }
}

/** A family's children in the tree, each once, in the order recorded. */
function childrenOf(index: TreeIndex, family: TreeGraphFamily) {
  const seen = new Set<string>()
  return family.children.filter((child) => {
    if (seen.has(child.personId) || !index.people.has(child.personId)) return false
    seen.add(child.personId)
    return true
  })
}

/** Rows each side of a direct-line person may reach down to (see `side`). */
interface Limits {
  left: number
  right: number
}

/** The layout of Whole family around `focusId`, or undefined when the tree has no such person. */
export function layoutFamily(
  index: TreeIndex,
  focusId: string,
  options: LayoutOptions = {},
): TreeLayout | undefined {
  if (!index.people.has(focusId)) return undefined
  const up = generations(options.up, FAMILY_DEFAULT_UP)
  const down = generations(options.down, FAMILY_DEFAULT_DOWN)
  const chosen = options.parentFamilies ?? {}
  const parentChoices: ParentChoice[] = []

  /** A person's own block below them (#154), as a piece with them at x = 0. */
  function block(
    personId: string,
    key: string,
    generation: number,
    limit: number,
    roles: { self: BoxRole; nested: BoxRole },
  ): Piece {
    const sink: Sink = { people: [], lines: [], hidden: [] }
    const node = buildDown(index, personId, key, generation, Math.min(down, limit), limit < down)
    const x = placeDown(node, 0, generation, roles, sink)
    const piece = pieceFrom(sink)
    shift(piece, -x)
    return piece
  }

  /**
   * A direct-line ancestor at x = 0 with their families other than the one shown below them,
   * all on their outer side (`outward` -1 for left, 1 for right): children with only them as a
   * parent nearest, then each partner in turn, further out. The first partner is joined
   * straight to them; later ones by a line below the boxes between, as in the hourglass. Their
   * children reach down to `limit`, and are counted as left out past it.
   */
  function ancestorUnit(
    personId: string,
    key: string,
    generation: number,
    outward: -1 | 1,
    limit: number,
    directFamilyId: string | undefined,
  ): Piece {
    const unit = emptyPiece()
    addBox(unit, { kind: 'person', key, personId, role: 'ancestor', x: 0, generation })
    if (limit < generation) return unit
    const showChildren = generation < Math.min(down, limit)

    const families = (index.asPartner.get(personId) ?? []).flatMap((family, familyIndex) => {
      if (family.id === directFamilyId) return []
      const partnerId = family.partners.find(
        (partner) => partner !== personId && index.people.has(partner),
      )
      const children = childrenOf(index, family)
      if (partnerId === undefined && children.length === 0) return []
      return [{ family, familyIndex, partnerId, children }]
    })
    const lone = families.filter((each) => each.partnerId === undefined)
    const partnered = families.filter((each) => each.partnerId !== undefined)

    let previous = 0
    let position = 0
    for (const { family, familyIndex, partnerId, children } of [...lone, ...partnered]) {
      const relationship =
        (relationships: Partial<Record<string, ChildRelationship>> | undefined) =>
        (parentId: string): ChildRelationship =>
          relationships?.[parentId] ?? 'birth'
      const partnerKey = `p:${key}.${String(familyIndex)}`
      const below = position > 0 && partnerId !== undefined ? { below: position } : {}

      let kids: { piece: Piece; xs: number[] } | undefined
      if (showChildren && children.length > 0) {
        const packed = pack(
          children.map((child, childIndex) =>
            block(
              child.personId,
              `d:${key}.${String(familyIndex)}.${String(childIndex)}`,
              generation + 1,
              limit,
              { self: 'relative', nested: 'relative' },
            ),
          ),
        )
        kids = { piece: packed.piece, xs: packed.offsets }
      }

      // The children start under where the line drops and go outward, clear of those before.
      let drop = partnerId === undefined ? 0 : previous + outward * 0.5
      if (kids) {
        const nearest = () => (outward < 0 ? Math.max(...kids.xs) : Math.min(...kids.xs))
        const move = (by: number) => {
          shift(kids.piece, by)
          kids.xs = kids.xs.map((each) => each + by)
        }
        move(drop - nearest())
        const clear = outward < 0 ? clearance(kids.piece, unit) : clearance(unit, kids.piece)
        if (clear > 0) move(outward * clear)
        if (partnerId !== undefined) {
          drop = outward < 0 ? Math.min(drop, nearest()) : Math.max(drop, nearest())
          move(drop - nearest())
        }
      }

      let partnerX = 0
      if (partnerId !== undefined) {
        partnerX = position === 0 ? 2 * drop : drop + outward * 0.5
        addBox(unit, {
          kind: 'person',
          key: partnerKey,
          personId: partnerId,
          role: 'partner',
          x: partnerX,
          generation,
        })
        unit.lines.push({
          kind: 'partners',
          familyId: family.id,
          from: key,
          to: partnerKey,
          ...below,
        })
      }
      const parents =
        partnerId === undefined ? [key] : outward < 0 ? [partnerKey, key] : [key, partnerKey]
      const parentIds =
        partnerId === undefined
          ? [personId]
          : outward < 0
            ? [partnerId, personId]
            : [personId, partnerId]

      if (kids && kids.xs.length > 0) {
        merge(unit, kids.piece)
        addChildren(
          unit,
          {
            kind: 'children',
            familyId: family.id,
            parents,
            x: drop,
            ...below,
            children: children.map((child, childIndex) => ({
              key: `d:${key}.${String(familyIndex)}.${String(childIndex)}`,
              relationships: parentIds.map(relationship(child.relationships)),
            })),
          },
          generation,
          kids.xs,
        )
      } else if (children.length > 0) {
        addHidden(
          unit,
          { familyId: family.id, parents, x: drop, ...below, count: children.length },
          generation,
        )
      }

      if (partnerId !== undefined) {
        previous = partnerX
        position += 1
      }
    }
    return unit
  }

  /**
   * The chart grown from a direct-line person at x = 0: their own block, their brothers and
   * sisters, and above them their parents with each parent's side. `facing` is where their
   * partner in the direct line sits; the focus person has none. `limits` are the rows each side
   * may reach down to: nothing reaches down past a direct-line couple on the side between them.
   */
  function side(
    personId: string,
    key: string,
    generation: number,
    facing: 'left' | 'right' | undefined,
    limits: Limits,
    directFamilyId?: string,
  ): { piece: Piece; x: number } {
    const outer = facing === 'right' ? limits.left : limits.right
    const unit =
      facing === undefined
        ? block(personId, key, generation, down, { self: 'focus', nested: 'descendant' })
        : ancestorUnit(
            personId,
            key,
            generation,
            facing === 'right' ? -1 : 1,
            outer,
            directFamilyId,
          )
    if (generation - 1 < -up) return { piece: unit, x: 0 }

    // Brothers and sisters: around the focus person in the order recorded, or on an
    // ancestor's outer side, with the ancestor at the end nearest their partner.
    const above = parentFamily(index, personId, chosen, parentChoices)
    const recorded = above
      ? childrenOf(index, above.family)
      : [{ personId, relationships: undefined }]
    const own = Math.max(
      0,
      recorded.findIndex((child) => child.personId === personId),
    )
    const sibling = (childIndex: number, limit: number) => {
      const child = recorded[childIndex]
      if (!child || limit < generation) return undefined
      const childKey = `s:${key}.${String(childIndex)}`
      return {
        key: childKey,
        child,
        piece: block(child.personId, childKey, generation, limit, {
          self: 'relative',
          nested: 'relative',
        }),
      }
    }
    const others = recorded.map((_, childIndex) => childIndex).filter((each) => each !== own)
    const self = {
      key,
      child: recorded[own] ?? { personId, relationships: undefined },
      piece: unit,
    }
    const entries =
      facing === undefined
        ? [
            ...others.filter((each) => each < own).map((each) => sibling(each, limits.left)),
            self,
            ...others.filter((each) => each > own).map((each) => sibling(each, limits.right)),
          ]
        : facing === 'right'
          ? [...others.map((each) => sibling(each, limits.left)), self]
          : [self, ...others.map((each) => sibling(each, limits.right))]
    const shown = entries.filter((entry) => entry !== undefined)
    // Lines below a direct-line ancestor's row stay on their own side of them, so the line from
    // them and their partner drops clear of every other family's.
    const ownPosition = shown.indexOf(self)
    const reach = (piece: Piece, end: 0 | 1) => piece.gaps.get(generation)?.[end]
    const { piece: group, offsets } = pack(
      shown.map((entry) => entry.piece),
      (piece, position, before) => {
        if (facing === 'right' && position === ownPosition) {
          return reach(before, 1) ?? -Infinity
        }
        if (facing === 'left' && position > ownPosition) {
          const first = reach(piece, 0)
          return first === undefined ? -Infinity : -first
        }
        return -Infinity
      },
    )
    const childXs = offsets
    const x = offsets[ownPosition] ?? 0
    const first = Math.min(...childXs)
    const last = Math.max(...childXs)
    widen(group.gaps, generation - 1, first, last)

    // The parents, or placeholders for those not recorded, side by side over the children.
    const known = above ? above.family.partners.filter((partner) => index.people.has(partner)) : []
    const familyId = above ? { familyId: above.family.id } : {}
    const parentSide = (slot: 0 | 1): { piece: Piece; x: number; key: string } => {
      const parentId = known[slot]
      if (parentId === undefined) {
        const missing = emptyPiece()
        const missingKey = `m:${key}.${String(slot)}`
        addBox(missing, {
          kind: 'missing-parent',
          key: missingKey,
          x: 0,
          generation: generation - 1,
          childKey: key,
          ...familyId,
        })
        return { piece: missing, x: 0, key: missingKey }
      }
      const parentKey = `a:${key}.${String(slot)}`
      const parentLimits: Limits =
        slot === 0
          ? { left: limits.left, right: generation - 2 }
          : { left: generation - 2, right: limits.right }
      return {
        ...side(
          parentId,
          parentKey,
          generation - 1,
          slot === 0 ? 'right' : 'left',
          parentLimits,
          above?.family.id,
        ),
        key: parentKey,
      }
    }

    const center = (first + last) / 2
    const left = parentSide(0)
    shift(left.piece, center - 0.5 - left.x)
    left.x = center - 0.5
    const leftClear = Math.max(
      clearance(left.piece, group),
      facing === 'right' ? (reach(left.piece, 1) ?? -Infinity) - x : -Infinity,
    )
    if (leftClear > 0) {
      shift(left.piece, -leftClear)
      left.x -= leftClear
    }
    const right = parentSide(1)
    shift(right.piece, center + 0.5 - right.x)
    right.x = center + 0.5
    const rightClear = Math.max(
      clearance(group, right.piece),
      clearance(left.piece, right.piece),
      facing === 'left' ? x - (reach(right.piece, 0) ?? Infinity) : -Infinity,
    )
    if (rightClear > 0) {
      shift(right.piece, rightClear)
      right.x += rightClear
    }

    const piece = group
    merge(piece, left.piece)
    merge(piece, right.piece)
    const drop = (left.x + right.x) / 2
    const parentIds = [known[0], known[1]]
    piece.lines.push({ kind: 'partners', ...familyId, from: left.key, to: right.key })
    addChildren(
      piece,
      {
        kind: 'children',
        ...familyId,
        parents: [left.key, right.key],
        x: drop,
        children: shown.map((entry) => ({
          key: entry.key,
          relationships: parentIds.map((parentId) =>
            parentId === undefined ? 'unknown' : (entry.child.relationships?.[parentId] ?? 'birth'),
          ),
        })),
      },
      generation - 1,
      childXs,
    )
    return { piece, x }
  }

  const { piece, x } = side(focusId, FOCUS_KEY, 0, undefined, { left: down, right: down })
  shift(piece, -x)

  const appearances = new Map<string, number>()
  for (const box of piece.people) {
    appearances.set(box.personId, (appearances.get(box.personId) ?? 0) + 1)
  }
  const boxes: LayoutBox[] = [
    ...piece.people.map((box) => ({ ...box, repeated: (appearances.get(box.personId) ?? 0) > 1 })),
    ...piece.missing,
  ]
  const xs = boxes.map((box) => box.x)
  const rows = boxes.map((box) => box.generation)
  return {
    boxes,
    connectors: piece.lines,
    hidden: piece.hidden,
    parentChoices,
    bounds: {
      left: Math.min(...xs) - 0.5,
      right: Math.max(...xs) + 0.5,
      top: Math.min(...rows),
      bottom: Math.max(...rows),
    },
  }
}
