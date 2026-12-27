import type { ChildRelationship } from '@dendrogeny/domain'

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
