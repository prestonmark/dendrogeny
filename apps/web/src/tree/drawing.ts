import type { ChildRelationship } from '@dendrogeny/domain'
import type { Connector, LayoutBox } from './layout.ts'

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
    : `c:${connector.parent}:${connector.child}`
}

/**
 * Which child lines carry a label saying how the child is linked: one per child where the
 * lines meet, or one per line where they don't. Mixed children are linked to the parents
 * shown in different ways, such as birth and adopted.
 */
export function lineLabels(connectors: readonly Connector[]): {
  labelled: ReadonlySet<string>
  mixed: ReadonlySet<string>
} {
  const linksTo = new Map<string, Set<string>>()
  for (const connector of connectors) {
    if (connector.kind !== 'child') continue
    const kinds = linksTo.get(connector.child) ?? new Set()
    kinds.add(connector.relationship)
    linksTo.set(connector.child, kinds)
  }
  const labelled = new Set<string>()
  const labelledChildren = new Set<string>()
  for (const connector of connectors) {
    if (connector.kind !== 'child') continue
    if (linksTo.get(connector.child)?.size !== 1 || !labelledChildren.has(connector.child)) {
      labelled.add(lineKey(connector))
      labelledChildren.add(connector.child)
    }
  }
  const mixed = new Set([...linksTo].filter(([, kinds]) => kinds.size > 1).map(([child]) => child))
  return { labelled, mixed }
}

export interface LineDrawing {
  d: string
  /** The kind of child link, for a child line. */
  relationship?: ChildRelationship
  dashes?: string
  label?: { x: number; y: number; anchor: 'start' | 'end'; text: string }
}

/**
 * How a line is drawn: partners are joined side by side; a child hangs below each parent
 * shown. Undefined when a box it joins isn't in the layout.
 */
export function lineDrawing(
  connector: Connector,
  byKey: ReadonlyMap<string, LayoutBox>,
  { mixed, labelled }: { mixed: ReadonlySet<string>; labelled: boolean },
): LineDrawing | undefined {
  if (connector.kind === 'partners') {
    const from = byKey.get(connector.from)
    const to = byKey.get(connector.to)
    if (!from || !to) return undefined
    const a = boxCenter(from)
    const b = boxCenter(to)
    const [left, right] = a.x < b.x ? [a, b] : [b, a]
    // Next to each other, or ancestors (whose row has no one else between them), a straight
    // line; further apart in a row with others between, a bracket below those boxes, so it
    // doesn't look as if they were partners too.
    const straight = Math.abs(from.x - to.x) <= 1 || from.generation < 0
    return {
      d: straight
        ? `M${String(left.x + BOX_WIDTH / 2)},${String(left.y)}H${String(right.x - BOX_WIDTH / 2)}`
        : `M${String(left.x)},${String(left.y + BOX_HEIGHT / 2)}v12H${String(right.x)}v-12`,
    }
  }

  const parent = byKey.get(connector.parent)
  const child = byKey.get(connector.child)
  if (!parent || !child) return undefined
  const p = boxCenter(parent)
  const c = boxCenter(child)
  const look = connectorLook(connector.relationship)
  // When a child's links differ, such as birth and adopted, each parent's line meets the child
  // a little to its own side, so both patterns stay visible all the way down.
  const side = mixed.has(connector.child) ? Math.sign(p.x - c.x) * 12 : 0
  const top = p.y + BOX_HEIGHT / 2
  const bottom = c.y - BOX_HEIGHT / 2
  const middle = (top + bottom) / 2
  const end = c.x + side
  const dashes = DASHES[look.pattern]
  return {
    d: `M${String(p.x)},${String(top)}V${String(middle)}H${String(end)}V${String(bottom)}`,
    relationship: connector.relationship,
    ...(dashes !== undefined && { dashes }),
    ...(labelled &&
      look.label !== undefined && {
        label: {
          x: end + (side < 0 ? -4 : 4),
          y: (middle + bottom) / 2,
          anchor: side < 0 ? 'end' : 'start',
          text: look.label,
        },
      }),
  }
}

export const NAME_LINE = { height: 17, size: 14 }
export const YEARS_LINE = { height: 15, size: 12 }

export interface BoxLine {
  text: string
  /** A name, the words for no name, or life years: each drawn its own way. */
  kind: 'name' | 'no-name' | 'years'
  baseline: number
}

/** The lines of text in a box, centered on `y`: up to two of name and two of life years. */
export function boxLines(name: string, years: string | undefined, y: number): BoxLine[] {
  const rows = [
    ...(name === ''
      ? [{ text: fitName(''), line: NAME_LINE, kind: 'no-name' as const }]
      : wrapText(name, NAME_CHARACTERS, 2).map((text) => ({
          text,
          line: NAME_LINE,
          kind: 'name' as const,
        }))),
    ...(years === undefined ? [] : wrapText(years, YEARS_CHARACTERS, 2)).map((text) => ({
      text,
      line: YEARS_LINE,
      kind: 'years' as const,
    })),
  ]
  let top = y - rows.reduce((sum, row) => sum + row.line.height, 0) / 2
  return rows.map(({ text, line, kind }) => {
    // From the middle of the line to the baseline of its letters.
    const baseline = top + line.height / 2 + line.size * 0.35
    top += line.height
    return { text, kind, baseline }
  })
}
