import type { ChildRelationship } from '@dendrogeny/domain'
import type {
  ChildrenConnector,
  Connector,
  HiddenChildren,
  LayoutBox,
  PartnersConnector,
} from './layout.ts'

/**
 * How the tree view turns the layout's positions into SVG pixels, and how its lines and
 * movement look (ADR 0010, #85). Boxes are plain SVG, so saving as an image (#93) can reuse
 * them.
 */

export const BOX_WIDTH = 176
export const BOX_HEIGHT = 80
/** A box and the gap beside it. */
export const COLUMN_WIDTH = 200
/** A box and the gap below it, where lines and their labels go. */
export const ROW_HEIGHT = 136
/** Characters of a name that fit on a line of a box at the size it's drawn. */
export const NAME_CHARACTERS = 22
/** Characters of life years that fit on a line, in their smaller type. */
export const YEARS_CHARACTERS = 27

export interface Point {
  x: number
  y: number
}

/** The center of a box, in pixels, with the focus person at 0, 0. */
export function boxCenter(box: { x: number; generation: number }): Point {
  return { x: box.x * COLUMN_WIDTH, y: box.generation * ROW_HEIGHT }
}

export interface ConnectorLook {
  pattern: 'solid' | 'dashed' | 'dotted'
  /** Words beside the line, so the kind of link isn't told by its pattern alone. */
  label?: string
}

/** Birth links are plain; adopted, foster, step and other links are patterned and labelled. */
export function connectorLook(relationship: ChildRelationship): ConnectorLook {
  switch (relationship) {
    case 'birth':
      return { pattern: 'solid' }
    case 'adopted':
    case 'foster':
      return { pattern: 'dashed', label: relationship }
    case 'step':
    case 'other':
      return { pattern: 'dotted', label: relationship }
    case 'unknown':
      return { pattern: 'dotted' }
  }
}

/** SVG dash arrays for each pattern. */
export const DASHES: Record<ConnectorLook['pattern'], string | undefined> = {
  solid: undefined,
  dashed: '8 5',
  dotted: '2 4',
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/** A name short enough for a line of its box, ending in "…" when cut, at a whole character. */
export function fitName(name: string): string {
  return name === '' ? 'No name recorded' : cut(name, NAME_CHARACTERS)
}

function cut(text: string, characters: number): string {
  const parts = [...graphemes.segment(text)].map((part) => part.segment)
  if (parts.length <= characters) return text
  return `${parts
    .slice(0, characters - 1)
    .join('')
    .trimEnd()}…`
}

const length = (text: string) => [...graphemes.segment(text)].length

/**
 * Text broken between words into at most `lines` lines of `characters` each. Only what is
 * left for the last line is cut short, so a box shows whole names wherever they fit.
 */
export function wrapText(text: string, characters: number, lines: number): string[] {
  let rest = text.split(/\s+/).filter((word) => word !== '')
  const wrapped: string[] = []
  while (rest.length > 0 && wrapped.length < lines - 1) {
    let take = 1
    while (take < rest.length && length(rest.slice(0, take + 1).join(' ')) <= characters) {
      take += 1
    }
    const line = rest.slice(0, take).join(' ')
    // A word too long for a line is cut on the last line instead.
    if (length(line) > characters) break
    wrapped.push(line)
    rest = rest.slice(take)
  }
  if (rest.length > 0) wrapped.push(cut(rest.join(' '), characters))
  return wrapped
}

export interface ViewTransform {
  x: number
  y: number
  k: number
}

/** The view transform that puts a point in the middle of the view at scale `k`. */
export function centeredOn(
  point: Point,
  view: { width: number; height: number },
  k: number,
): ViewTransform {
  return { x: view.width / 2 - k * point.x, y: view.height / 2 - k * point.y, k }
}

/** How long recentering and zooming take: not at all with reduced motion. */
export function motionDuration(reducedMotion: boolean): number {
  return reducedMotion ? 0 : 300
}

/** Whether the person has asked their device for less motion. */
export function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false
}

/** Space around the boxes in a printed or saved picture (#93). */
export const PICTURE_MARGIN = 24

/** The area a picture of these boxes covers, in the drawing's pixels, with a margin. */
export function pictureBounds(boxes: readonly { x: number; generation: number }[]): {
  x: number
  y: number
  width: number
  height: number
} {
  const centers = boxes.map(boxCenter)
  const left = Math.min(...centers.map((point) => point.x)) - BOX_WIDTH / 2 - PICTURE_MARGIN
  const right = Math.max(...centers.map((point) => point.x)) + BOX_WIDTH / 2 + PICTURE_MARGIN
  const top = Math.min(...centers.map((point) => point.y)) - BOX_HEIGHT / 2 - PICTURE_MARGIN
  const bottom = Math.max(...centers.map((point) => point.y)) + BOX_HEIGHT / 2 + PICTURE_MARGIN
  return { x: left, y: top, width: right - left, height: bottom - top }
}

/** A line's key, unique in its layout. */
export function lineKey(connector: Connector): string {
  return connector.kind === 'partners'
    ? `p:${connector.from}:${connector.to}`
    : `c:${connector.parents.join('+')}:${connector.familyId ?? ''}`
}

/** How far apart lines below the boxes run, and where they leave the person's box (#154). */
export const BELOW_STEP = 8
export const BELOW_START = 12
/** Characters of a parent's name in a line's label. */
export const LABEL_NAME_CHARACTERS = 16

const n = (value: number) => String(value)

/**
 * The line between partners: straight between their boxes, or, with others between them,
 * below those boxes at its own depth, leaving the person's box beside its middle.
 * Undefined when a box it joins isn't in the layout.
 */
export function partnersLine(
  connector: PartnersConnector,
  byKey: ReadonlyMap<string, LayoutBox>,
): string | undefined {
  const fromBox = byKey.get(connector.from)
  const toBox = byKey.get(connector.to)
  if (!fromBox || !toBox) return undefined
  const from = boxCenter(fromBox)
  const to = boxCenter(toBox)
  if (connector.below === undefined) {
    const [left, right] = from.x < to.x ? [from, to] : [to, from]
    return `M${n(left.x + BOX_WIDTH / 2)},${n(left.y)}H${n(right.x - BOX_WIDTH / 2)}`
  }
  const bottom = from.y + BOX_HEIGHT / 2
  const start = from.x + Math.sign(to.x - from.x) * BELOW_START * connector.below
  const depth = bottom + BELOW_STEP * connector.below
  return `M${n(start)},${n(bottom)}V${n(depth)}H${n(to.x)}V${n(bottom)}`
}

export interface ChildLine {
  key: string
  d: string
  /** The link the line's pattern shows. */
  relationship: ChildRelationship
  dashes?: string
  /** Words beside the line, so the kind of link isn't told by its pattern alone. */
  label?: { x: number; y: number; text: string }
}

export interface FamilyLines {
  /** The drop from the parents, and the bar over the children. */
  drop: string
  children: ChildLine[]
}

/**
 * A family's lines (#154): one drops from the middle of the parents' line, or from a lone
 * parent's box, to a bar over the children, and each child hangs from the bar. Undefined when
 * a parent's box isn't in the layout.
 */
export function familyLines(
  connector: ChildrenConnector,
  byKey: ReadonlyMap<string, LayoutBox>,
  nameOf: (personId: string) => string,
): FamilyLines | undefined {
  const parents = connector.parents.map((key) => byKey.get(key))
  if (parents.some((parent) => parent === undefined)) return undefined
  const known = parents.filter((parent) => parent !== undefined)
  const y = boxCenter(known[0] ?? { x: 0, generation: 0 }).y
  const bottom = y + BOX_HEIGHT / 2
  const bar = bottom + (ROW_HEIGHT - BOX_HEIGHT) / 2
  const childTop = y + ROW_HEIGHT - BOX_HEIGHT / 2
  const start =
    known.length === 1
      ? bottom
      : connector.below === undefined
        ? y
        : bottom + BELOW_STEP * connector.below
  const x = connector.x * COLUMN_WIDTH

  const children: ChildLine[] = []
  const xs = [x]
  for (const child of connector.children) {
    const box = byKey.get(child.key)
    if (!box) continue
    const childX = boxCenter(box).x
    xs.push(childX)
    const { relationship, label } = childLink(known, child.relationships, nameOf)
    const dashes = DASHES[connectorLook(relationship).pattern]
    children.push({
      key: child.key,
      d: `M${n(childX)},${n(bar)}V${n(childTop)}`,
      relationship,
      ...(dashes !== undefined && { dashes }),
      ...(label !== undefined && {
        label: { x: childX + 4, y: (bar + childTop) / 2, text: label },
      }),
    })
  }
  const left = Math.min(...xs)
  const right = Math.max(...xs)
  return {
    drop: `M${n(x)},${n(start)}V${n(bar)}${left < right ? `M${n(left)},${n(bar)}H${n(right)}` : ''}`,
    children,
  }
}

export interface HiddenMarker {
  /** From the parents' line, or a lone parent's box, down to the tag. */
  drop: string
  /** The tag, centered where the children's bar would be. */
  tag: { x: number; y: number; width: number; height: number }
  text: string
}

const TAG_HEIGHT = 20
/** Roughly the width of a character in the tag's small type, and the space either side. */
const TAG_CHARACTER = 7
const TAG_PADDING = 10

/**
 * Where children are left out of Whole family (#157, #158): a short line down from where their
 * family's line would drop, to a tag saying how many. The layout keeps other lines at least
 * half a column from it, so the tag fits. Undefined when a parent's box isn't in the layout.
 */
export function hiddenMarker(
  marker: HiddenChildren,
  byKey: ReadonlyMap<string, LayoutBox>,
): HiddenMarker | undefined {
  const parents = marker.parents.map((key) => byKey.get(key))
  const [first] = parents
  if (!first || parents.some((parent) => parent === undefined)) return undefined
  const y = boxCenter(first).y
  const bottom = y + BOX_HEIGHT / 2
  const start =
    parents.length === 1
      ? bottom
      : marker.below === undefined
        ? y
        : bottom + BELOW_STEP * marker.below
  const middle = bottom + (ROW_HEIGHT - BOX_HEIGHT) / 2
  const x = marker.x * COLUMN_WIDTH
  const text = `${String(marker.count)} more`
  const width = text.length * TAG_CHARACTER + 2 * TAG_PADDING
  const top = middle - TAG_HEIGHT / 2
  return {
    drop: `M${n(x)},${n(start)}V${n(top)}`,
    tag: { x: x - width / 2, y: top, width, height: TAG_HEIGHT },
    text,
  }
}

/** What a marker means, for its tooltip: how many, and who to center on to see them. */
export function hiddenMarkerTitle(count: number, parentNames: readonly string[]): string {
  const children = count === 1 ? '1 child' : `${String(count)} children`
  const names = parentNames.map((name) => (name === '' ? 'the parent with no name' : name))
  return `${children} not shown here. Center the tree on ${names.join(' or ')} to see them.`
}

/**
 * The link a child's line shows, from the parents recorded, not their placeholders: the
 * same link to each, or else the first that isn't by birth, with the parent's name in the label.
 */
function childLink(
  parents: readonly LayoutBox[],
  relationships: readonly ChildRelationship[],
  nameOf: (personId: string) => string,
): { relationship: ChildRelationship; label?: string } {
  const links = parents.flatMap((parent, position) =>
    parent.kind === 'person'
      ? [{ personId: parent.personId, relationship: relationships[position] ?? 'unknown' }]
      : [],
  )
  const [first] = links
  if (!first) return { relationship: 'unknown' }
  if (links.every((link) => link.relationship === first.relationship)) {
    const label = connectorLook(first.relationship).label
    return { relationship: first.relationship, ...(label !== undefined && { label }) }
  }
  const others = links.filter((link) => link.relationship !== 'birth')
  const labels = others.flatMap((link) => {
    const word = connectorLook(link.relationship).label
    return word === undefined ? [] : [`${word} by ${parentName(nameOf(link.personId))}`]
  })
  return {
    relationship: others[0]?.relationship ?? 'birth',
    ...(labels.length > 0 && { label: labels.join(', ') }),
  }
}

function parentName(name: string): string {
  return name === '' ? 'an unnamed parent' : cut(name, LABEL_NAME_CHARACTERS)
}

export const NAME_LINE = { height: 17, size: 14 }
export const YEARS_LINE = { height: 15, size: 12 }

export interface BoxLine {
  text: string
  /** A name, the words for no name, or life years: each drawn its own way. */
  kind: 'name' | 'no-name' | 'years'
  baseline: number
}

/** A main photo's size in a box (#241), its space from the box's edge, and from the words. */
export const PHOTO_SIZE = 52
const PHOTO_MARGIN = 10
const PHOTO_GAP = 9
/** Characters that fit on a line beside a photo, of a name and of life years. */
const NAME_BESIDE_PHOTO = 13
const YEARS_BESIDE_PHOTO = 16
/** A face drawn smaller than this, in pixels on screen, can't be told from another. */
const SMALLEST_FACE = 16

export interface BoxContents {
  /** Where the main photo goes, at the left of the box. */
  photo?: { x: number; y: number; width: number; height: number }
  /** Where each line of text starts, or its middle. */
  text: { x: number; anchor: 'start' | 'middle' }
  lines: BoxLine[]
}

/**
 * What goes in a box centered on a point. Without a photo, the words are centered in it: up to
 * two lines of name and two of life years. Beside a photo there's less room for each line, so a
 * name can have three when the years leave room.
 */
export function boxContents(
  { x, y }: Point,
  name: string,
  years: string | undefined,
  hasPhoto: boolean,
): BoxContents {
  const yearsLines =
    years === undefined ? [] : wrapText(years, hasPhoto ? YEARS_BESIDE_PHOTO : YEARS_CHARACTERS, 2)
  if (!hasPhoto) {
    return {
      text: { x, anchor: 'middle' },
      lines: boxLines(name, NAME_CHARACTERS, 2, yearsLines, y),
    }
  }
  const left = x - BOX_WIDTH / 2 + PHOTO_MARGIN
  return {
    photo: { x: left, y: y - PHOTO_SIZE / 2, width: PHOTO_SIZE, height: PHOTO_SIZE },
    text: { x: left + PHOTO_SIZE + PHOTO_GAP, anchor: 'start' },
    lines: boxLines(name, NAME_BESIDE_PHOTO, yearsLines.length > 1 ? 2 : 3, yearsLines, y),
  }
}

/**
 * The boxes whose photos should be loaded: those in view, and up to half a view beyond it on each
 * side. None when zoomed out so far that a face would be a dot, as hundreds can then be in view.
 */
export function photosWanted<T extends { x: number; generation: number }>(
  boxes: readonly T[],
  view: ViewTransform,
  size: { width: number; height: number },
): T[] {
  if (size.width === 0 || size.height === 0 || PHOTO_SIZE * view.k < SMALLEST_FACE) return []
  const near = (middle: number, box: number, length: number) =>
    middle + box / 2 > -length / 2 && middle - box / 2 < length * 1.5
  return boxes.filter((box) => {
    const { x, y } = boxCenter(box)
    return (
      near(view.x + view.k * x, BOX_WIDTH * view.k, size.width) &&
      near(view.y + view.k * y, BOX_HEIGHT * view.k, size.height)
    )
  })
}

/** The lines of text in a box, centered on `y`. */
function boxLines(
  name: string,
  characters: number,
  nameLines: number,
  years: readonly string[],
  y: number,
): BoxLine[] {
  const rows = [
    ...(name === ''
      ? wrapText(fitName(''), characters, 2)
      : wrapText(name, characters, nameLines)
    ).map((text) => ({
      text,
      line: NAME_LINE,
      kind: name === '' ? ('no-name' as const) : ('name' as const),
    })),
    ...years.map((text) => ({ text, line: YEARS_LINE, kind: 'years' as const })),
  ]
  let top = y - rows.reduce((sum, row) => sum + row.line.height, 0) / 2
  return rows.map(({ text, line, kind }) => {
    // From the middle of the line to the baseline of its letters.
    const baseline = top + line.height / 2 + line.size * 0.35
    top += line.height
    return { text, kind, baseline }
  })
}
