import { expect } from 'vitest'
import type { Connector, LayoutBox, TreeLayout } from '../tree/layout.ts'

// For tests only: reading a tree layout (#84, #157) by what its boxes show, and the rules every
// layout must keep, whichever view made it.

/** What a box shows: a person's ID, or "missing" for a missing-parent placeholder. */
export const shown = (box: LayoutBox) => (box.kind === 'person' ? box.personId : 'missing')

/** The boxes in one row, left to right. */
export function row(result: TreeLayout, generation: number): LayoutBox[] {
  return result.boxes.filter((box) => box.generation === generation).sort((a, b) => a.x - b.x)
}

export const rowOf = (result: TreeLayout, generation: number) => row(result, generation).map(shown)

/** The one box for a person; fails if they appear more or less than once. */
export function boxOf(result: TreeLayout, personId: string): LayoutBox {
  const boxes = result.boxes.filter((box) => box.kind === 'person' && box.personId === personId)
  if (boxes.length !== 1) throw new Error(`${personId} appears ${String(boxes.length)} times`)
  return boxes[0] as LayoutBox
}

/**
 * Child links as "parent > child: relationship", from each family's lines, by what the boxes
 * show.
 */
export function childLinks(result: TreeLayout): string[] {
  const byKey = new Map(result.boxes.map((box) => [box.key, box]))
  return result.connectors
    .flatMap((connector) => {
      if (connector.kind !== 'children') return []
      return connector.children.flatMap((child) =>
        connector.parents.map((parentKey, position) => {
          const parent = byKey.get(parentKey)
          const box = byKey.get(child.key)
          if (!parent || !box) throw new Error('A connector names a box that is not there')
          return `${shown(parent)} > ${shown(box)}: ${String(child.relationships[position])}`
        }),
      )
    })
    .sort()
}

export type ChildrenConnector = Extract<Connector, { kind: 'children' }>
export type PartnersConnector = Extract<Connector, { kind: 'partners' }>

/** What a box shows, by its key. */
export function shownAt(result: TreeLayout, key: string): string {
  const box = result.boxes.find((each) => each.key === key)
  if (!box) throw new Error(`A connector names ${key}, which is not there`)
  return shown(box)
}

/** The lines of the family whose parents show these people, left to right. */
export function familyOf(result: TreeLayout, ...parents: string[]): ChildrenConnector {
  const found = result.connectors.filter(
    (connector): connector is ChildrenConnector =>
      connector.kind === 'children' &&
      connector.parents.map((key) => shownAt(result, key)).join(' + ') === parents.join(' + '),
  )
  if (found.length !== 1) {
    throw new Error(`${String(found.length)} families for ${parents.join(' + ')}`)
  }
  return found[0] as ChildrenConnector
}

/** The line between two partners, whichever way round it was made. */
export function partnersOf(result: TreeLayout, a: string, b: string): PartnersConnector {
  const names = (connector: PartnersConnector) =>
    [connector.from, connector.to].map((key) => shownAt(result, key)).sort()
  const found = result.connectors.filter(
    (connector): connector is PartnersConnector =>
      connector.kind === 'partners' && names(connector).join() === [a, b].sort().join(),
  )
  if (found.length !== 1) throw new Error(`${String(found.length)} lines for ${a} + ${b}`)
  return found[0] as PartnersConnector
}

/** Who a family's line reaches, left to right. */
export function childrenOf(result: TreeLayout, family: ChildrenConnector): string[] {
  return family.children.map((child) => shownAt(result, child.key))
}

/**
 * Where a family's line runs along the gap below its parents: from the drop to its farthest
 * child each way. The bar over the children is drawn there.
 */
export function span(
  family: ChildrenConnector,
  byKey: ReadonlyMap<string, LayoutBox>,
): [number, number] {
  const xs = [family.x, ...family.children.map((child) => byKey.get(child.key)?.x ?? family.x)]
  return [Math.min(...xs), Math.max(...xs)]
}

/** Partner connectors as "a + b", by what the boxes show. */
export function partnerLinks(result: TreeLayout): string[] {
  const byKey = new Map(result.boxes.map((box) => [box.key, box]))
  return result.connectors
    .flatMap((connector) => {
      if (connector.kind !== 'partners') return []
      const from = byKey.get(connector.from)
      const to = byKey.get(connector.to)
      if (!from || !to) throw new Error('A connector names a box that is not there')
      return [`${shown(from)} + ${shown(to)}`]
    })
    .sort()
}

/**
 * Every rule a layout must keep, whatever the tree. Rules checked for every pair of boxes or
 * lines gather what they find and are asserted once, so large generated layouts check quickly.
 */
export function expectWellFormed(result: TreeLayout) {
  const keys = result.boxes.map((box) => box.key)
  expect(new Set(keys).size).toBe(keys.length)
  const problems: string[] = []

  const rows = new Map<number, LayoutBox[]>()
  for (const box of result.boxes) {
    const row = rows.get(box.generation)
    if (row) row.push(box)
    else rows.set(box.generation, [box])
  }
  for (const [generation, boxes] of rows) {
    const xs = boxes.map((box) => box.x).sort((a, b) => a - b)
    for (let index = 1; index < xs.length; index += 1) {
      if ((xs[index] ?? 0) - (xs[index - 1] ?? 0) < 1 - 1e-9) {
        problems.push(`boxes overlap in row ${String(generation)} at ${String(xs[index])}`)
      }
    }
  }

  const byKey = new Map(result.boxes.map((box) => [box.key, box]))
  const at = (key: string): LayoutBox => {
    const box = byKey.get(key)
    if (!box) throw new Error(`A connector names ${key}, which is not there`)
    return box
  }
  const inRow = (generation: number) => rows.get(generation) ?? []
  const partners = result.connectors.filter((each) => each.kind === 'partners')
  const families = result.connectors.filter((each) => each.kind === 'children')
  const pair = (a: string, b: string) => [a, b].sort().join()
  const lineBetween = new Map<string, PartnersConnector>()
  for (const each of partners) {
    const key = pair(each.from, each.to)
    if (!lineBetween.has(key)) lineBetween.set(key, each)
  }

  for (const connector of partners) {
    const from = at(connector.from)
    const to = at(connector.to)
    expect(from.generation).toBe(to.generation)
    // A line runs below the boxes exactly when someone sits between the partners.
    const between = inRow(from.generation).some(
      (box) => box.x > Math.min(from.x, to.x) && box.x < Math.max(from.x, to.x),
    )
    expect(connector.below !== undefined).toBe(between)
  }
  // Lines below the boxes from the same person each run at their own depth.
  const depths = partners.flatMap((each) =>
    each.below === undefined ? [] : [`${each.from}@${String(each.below)}`],
  )
  expect(new Set(depths).size).toBe(depths.length)

  for (const family of families) {
    const parents = family.parents.map(at)
    expect([1, 2]).toContain(parents.length)
    const generation = parents[0]?.generation ?? 0
    expect(parents.every((parent) => parent.generation === generation)).toBe(true)
    const parentXs = parents.map((parent) => parent.x)
    expect(parentXs).toEqual([...parentXs].sort((a, b) => a - b))
    const children = family.children.map((child) => at(child.key))
    expect(children.length).toBeGreaterThan(0)
    expect(children.every((child) => child.generation === generation + 1)).toBe(true)
    const childXs = children.map((child) => child.x)
    expect(childXs).toEqual([...childXs].sort((a, b) => a - b))
    for (const child of family.children) {
      expect(child.relationships).toHaveLength(parents.length)
    }

    const [first, second] = parents
    if (first && second) {
      // Two parents: a line joins them, and the drop leaves it between them, clear of any box.
      const line = lineBetween.get(pair(first.key, second.key))
      expect(line).toBeDefined()
      expect(family.below).toBe(line?.below)
      expect(family.x).toBeGreaterThan(first.x)
      expect(family.x).toBeLessThan(second.x)
      for (const box of inRow(generation)) {
        if (Math.abs(box.x - family.x) < 0.5 - 1e-9) {
          problems.push(`${box.key} is in the way of the line to ${first.key}'s children`)
        }
      }
    } else {
      // One parent: the drop leaves their own box.
      expect(family.x).toBe(first?.x)
      expect(family.below).toBeUndefined()
    }
  }

  // Children left out of Whole family (#157) are marked where their line would drop: between
  // two parents, clear of any box, or at a lone parent's box, and never in another family's line.
  for (const marker of result.hidden) {
    const parents = marker.parents.map(at)
    expect([1, 2]).toContain(parents.length)
    expect(marker.count).toBeGreaterThan(0)
    const generation = parents[0]?.generation ?? 0
    const [first, second] = parents
    if (first && second) {
      expect(first.x).toBeLessThan(second.x)
      expect(marker.x).toBeGreaterThan(first.x)
      expect(marker.x).toBeLessThan(second.x)
      const line = lineBetween.get(pair(first.key, second.key))
      expect(line).toBeDefined()
      expect(marker.below).toBe(line?.below)
      for (const box of inRow(generation)) {
        if (Math.abs(box.x - marker.x) < 0.5 - 1e-9) {
          problems.push(`${box.key} is in the way of the marker under ${first.key}`)
        }
      }
    } else {
      expect(marker.x).toBe(first?.x)
      expect(marker.below).toBeUndefined()
    }
    for (const family of families) {
      if (at(family.parents[0] ?? '').generation !== generation) continue
      if (family.parents.length === 1 && family.parents.join() === marker.parents.join()) continue
      const [left, right] = span(family, byKey)
      if (!(marker.x < left || marker.x > right)) {
        problems.push(`the marker under ${marker.parents.join(' + ')} is in another family's line`)
      }
    }
  }

  // Lines from different parents never share a stretch, so following a child's line up leads
  // to one couple. Families of the same single parent share that parent's line.
  const spans = families.map((family) => ({
    family,
    generation: at(family.parents[0] ?? '').generation,
    lone: family.parents.length === 1 ? family.parents.join() : undefined,
    reach: span(family, byKey),
  }))
  for (const [index, { family: a, generation, lone, reach }] of spans.entries()) {
    for (const other of spans.slice(index + 1)) {
      if (other.generation !== generation) continue
      if (lone !== undefined && other.family.parents.join() === lone) continue
      const b = other.family
      const [aLeft, aRight] = reach
      const [bLeft, bRight] = other.reach
      if (!(aRight < bLeft || bRight < aLeft)) {
        problems.push(`the lines of ${a.parents.join(' + ')} and ${b.parents.join(' + ')} meet`)
      }
    }
  }
  expect(problems).toEqual([])

  const xs = result.boxes.map((box) => box.x)
  const generations = result.boxes.map((box) => box.generation)
  expect(result.bounds).toEqual({
    left: Math.min(...xs) - 0.5,
    right: Math.max(...xs) + 0.5,
    top: Math.min(...generations),
    bottom: Math.max(...generations),
  })
}
