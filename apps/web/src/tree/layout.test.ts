import type { ChildRelationship, TreeGraph } from '@dendrogeny/domain'
import { describe, expect, it } from 'vitest'
import { largeTree, randomTree, seededRandom, treeBuilder } from '../testing/trees.ts'
import {
  type Connector,
  DEFAULT_DOWN,
  DEFAULT_UP,
  indexTree,
  layoutTree,
  type LayoutBox,
  type LayoutOptions,
  type TreeLayout,
} from './layout.ts'

// Where every box and line in the tree view goes (ADR 0010, #84): pure functions, no React or
// DOM. x is in box widths, with the focus person at 0; generation is the row, ancestors above
// (negative) and descendants below. Boxes in a row must be at least 1 apart.

function layout(graph: TreeGraph, focus: string, options?: LayoutOptions): TreeLayout {
  const result = layoutTree(indexTree(graph), focus, options)
  if (!result) throw new Error(`No layout for ${focus}`)
  return result
}

/** What a box shows: a person's ID, or "missing" for a missing-parent placeholder. */
const shown = (box: LayoutBox) => (box.kind === 'person' ? box.personId : 'missing')

/** The boxes in one row, left to right. */
function row(result: TreeLayout, generation: number): LayoutBox[] {
  return result.boxes.filter((box) => box.generation === generation).sort((a, b) => a.x - b.x)
}

const rowOf = (result: TreeLayout, generation: number) => row(result, generation).map(shown)

/** The one box for a person; fails if they appear more or less than once. */
function boxOf(result: TreeLayout, personId: string): LayoutBox {
  const boxes = result.boxes.filter((box) => box.kind === 'person' && box.personId === personId)
  if (boxes.length !== 1) throw new Error(`${personId} appears ${String(boxes.length)} times`)
  return boxes[0] as LayoutBox
}

/**
 * Child links as "parent > child: relationship", from each family's lines, by what the boxes
 * show.
 */
function childLinks(result: TreeLayout): string[] {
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

type ChildrenConnector = Extract<Connector, { kind: 'children' }>
type PartnersConnector = Extract<Connector, { kind: 'partners' }>

/** What a box shows, by its key. */
function shownAt(result: TreeLayout, key: string): string {
  const box = result.boxes.find((each) => each.key === key)
  if (!box) throw new Error(`A connector names ${key}, which is not there`)
  return shown(box)
}

/** The lines of the family whose parents show these people, left to right. */
function familyOf(result: TreeLayout, ...parents: string[]): ChildrenConnector {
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
function partnersOf(result: TreeLayout, a: string, b: string): PartnersConnector {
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
function childrenOf(result: TreeLayout, family: ChildrenConnector): string[] {
  return family.children.map((child) => shownAt(result, child.key))
}

/**
 * Where a family's line runs along the gap below its parents: from the drop to its farthest
 * child each way. The bar over the children is drawn there.
 */
function span(family: ChildrenConnector, byKey: ReadonlyMap<string, LayoutBox>): [number, number] {
  const xs = [family.x, ...family.children.map((child) => byKey.get(child.key)?.x ?? family.x)]
  return [Math.min(...xs), Math.max(...xs)]
}

/** Partner connectors as "a + b", by what the boxes show. */
function partnerLinks(result: TreeLayout): string[] {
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

/** Every rule a layout must keep, whatever the tree. */
function expectWellFormed(result: TreeLayout) {
  const keys = result.boxes.map((box) => box.key)
  expect(new Set(keys).size).toBe(keys.length)

  const rows = new Map<number, LayoutBox[]>()
  for (const box of result.boxes)
    rows.set(box.generation, [...(rows.get(box.generation) ?? []), box])
  for (const boxes of rows.values()) {
    const xs = boxes.map((box) => box.x).sort((a, b) => a - b)
    for (let index = 1; index < xs.length; index += 1) {
      expect((xs[index] ?? 0) - (xs[index - 1] ?? 0)).toBeGreaterThanOrEqual(1 - 1e-9)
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
      const line = partners.find(
        (each) => [each.from, each.to].sort().join() === [first.key, second.key].sort().join(),
      )
      expect(line).toBeDefined()
      expect(family.below).toBe(line?.below)
      expect(family.x).toBeGreaterThan(first.x)
      expect(family.x).toBeLessThan(second.x)
      for (const box of inRow(generation)) {
        expect(Math.abs(box.x - family.x)).toBeGreaterThanOrEqual(0.5 - 1e-9)
      }
    } else {
      // One parent: the drop leaves their own box.
      expect(family.x).toBe(first?.x)
      expect(family.below).toBeUndefined()
    }
  }

  // Lines from different parents never share a stretch, so following a child's line up leads
  // to one couple. Families of the same single parent share that parent's line.
  for (const [index, a] of families.entries()) {
    for (const b of families.slice(index + 1)) {
      if (at(a.parents[0] ?? '').generation !== at(b.parents[0] ?? '').generation) continue
      if (a.parents.length === 1 && b.parents.join() === a.parents.join()) continue
      const [aLeft, aRight] = span(a, byKey)
      const [bLeft, bRight] = span(b, byKey)
      expect(aRight < bLeft || bRight < aLeft).toBe(true)
    }
  }

  const xs = result.boxes.map((box) => box.x)
  const generations = result.boxes.map((box) => box.generation)
  expect(result.bounds).toEqual({
    left: Math.min(...xs) - 0.5,
    right: Math.max(...xs) + 0.5,
    top: Math.min(...generations),
    bottom: Math.max(...generations),
  })
}

/** Gives `id` two parents, named after it, and so on up for `depth` generations. */
function addAncestors(builder: ReturnType<typeof treeBuilder>, id: string, depth: number) {
  if (depth === 0) return
  const parents = [builder.person(`${id}.0`), builder.person(`${id}.1`)]
  builder.family(parents, [id])
  for (const parent of parents) addAncestors(builder, parent, depth - 1)
}

describe('layoutTree', () => {
  it('shows 3 generations up and 2 down by default', () => {
    expect(DEFAULT_UP).toBe(3)
    expect(DEFAULT_DOWN).toBe(2)
  })

  it('gives nothing for someone not in the tree', () => {
    const builder = treeBuilder()
    builder.person('ada')
    expect(layoutTree(indexTree(builder.graph()), 'nobody')).toBeUndefined()
  })

  it('puts one person alone at the center, with placeholders for both missing parents', () => {
    const builder = treeBuilder()
    builder.person('ada')
    const result = layout(builder.graph(), 'ada')

    expect(boxOf(result, 'ada')).toMatchObject({
      kind: 'person',
      x: 0,
      generation: 0,
      role: 'focus',
      repeated: false,
    })
    const placeholders = row(result, -1)
    expect(placeholders.map(shown)).toEqual(['missing', 'missing'])
    expect(placeholders.map((box) => box.x)).toEqual([-0.5, 0.5])
    expect(
      placeholders.every((box) => box.kind === 'missing-parent' && box.familyId === undefined),
    ).toBe(true)
    expect(childLinks(result)).toEqual(['missing > ada: unknown', 'missing > ada: unknown'])
    // The placeholders are joined as parents are, and their line drops to her.
    expect(partnerLinks(result)).toEqual(['missing + missing'])
    expect(familyOf(result, 'missing', 'missing')).toMatchObject({ x: 0 })
    expect(result.boxes).toHaveLength(3)
    expect(result.parentChoices).toEqual([])
    expectWellFormed(result)
  })

  describe('ancestors', () => {
    const builder = treeBuilder()
    builder.person('kit')
    addAncestors(builder, 'kit', 4)
    const graph = builder.graph()

    it('go above, doubling each generation, up to 3 generations', () => {
      const result = layout(graph, 'kit')
      expect(rowOf(result, -1)).toEqual(['kit.0', 'kit.1'])
      expect(rowOf(result, -2)).toEqual(['kit.0.0', 'kit.0.1', 'kit.1.0', 'kit.1.1'])
      expect(row(result, -3)).toHaveLength(8)
      // The fourth generation is in the tree but not shown, and nobody gets placeholders.
      expect(row(result, -4)).toEqual([])
      expect(result.boxes.some((box) => box.kind === 'missing-parent')).toBe(false)
      expect(
        result.boxes
          .filter((box) => box.generation < 0)
          .every((box) => box.kind === 'person' && box.role === 'ancestor'),
      ).toBe(true)
      expectWellFormed(result)
    })

    it('put each person midway beneath their parents, the first partner on the left', () => {
      const result = layout(graph, 'kit')
      for (const box of result.boxes) {
        if (box.kind !== 'person' || box.generation <= -3) continue
        const left = boxOf(result, `${box.personId}.0`)
        const right = boxOf(result, `${box.personId}.1`)
        expect(left.generation).toBe(box.generation - 1)
        expect(left.x).toBeLessThan(right.x)
        expect(box.x).toBe((left.x + right.x) / 2)
      }
    })

    it('join each child to both parents, and the parents to each other', () => {
      const result = layout(graph, 'kit', { up: 1 })
      expect(childLinks(result)).toEqual(['kit.0 > kit: birth', 'kit.1 > kit: birth'])
      expect(partnerLinks(result)).toEqual(['kit.0 + kit.1'])
    })

    it("drop one line from the middle of each couple's line to their child", () => {
      const result = layout(graph, 'kit')
      for (const box of result.boxes) {
        if (box.kind !== 'person' || box.generation <= -3) continue
        const family = familyOf(result, `${box.personId}.0`, `${box.personId}.1`)
        expect(family.x).toBe(box.x)
        expect(family.below).toBeUndefined()
        expect(childrenOf(result, family)).toEqual([box.personId])
      }
      expectWellFormed(result)
    })

    it('show as many generations as asked', () => {
      expect(layout(graph, 'kit', { up: 1 }).bounds.top).toBe(-1)
      expect(layout(graph, 'kit', { up: 4 }).bounds.top).toBe(-4)
      expect(layout(graph, 'kit', { up: 0 }).bounds.top).toBe(0)
    })
  })

  describe('descendants', () => {
    const builder = treeBuilder()
    for (const id of ['ada', 'bram', 'cora', 'dov', 'eli', 'fay', 'gus', 'hal']) builder.person(id)
    builder.family(['ada', 'bram'], ['cora', 'dov'], { year: 1870 })
    builder.family(['cora', 'eli'], ['fay'])
    builder.family(['fay', 'gus'], ['hal'])
    const graph = builder.graph()

    it('go below, with partners beside each person whose children are shown, 2 generations down', () => {
      const result = layout(graph, 'ada')
      expect(rowOf(result, 0)).toEqual(['ada', 'bram'])
      expect(rowOf(result, 1)).toEqual(['cora', 'eli', 'dov'])
      // Fay's partner and child are below the generations shown.
      expect(rowOf(result, 2)).toEqual(['fay'])
      expect(result.bounds.bottom).toBe(2)
      expect(boxOf(result, 'ada')).toMatchObject({ x: 0, role: 'focus' })
      expect(boxOf(result, 'bram')).toMatchObject({ x: 1, role: 'partner' })
      expect(boxOf(result, 'eli')).toMatchObject({ role: 'partner' })
      expect(boxOf(result, 'dov')).toMatchObject({ role: 'descendant' })
      expectWellFormed(result)
    })

    it('join each child to both parents, and partners to each other', () => {
      const result = layout(graph, 'ada', { up: 0 })
      expect(childLinks(result)).toEqual([
        'ada > cora: birth',
        'ada > dov: birth',
        'bram > cora: birth',
        'bram > dov: birth',
        'cora > fay: birth',
        'eli > fay: birth',
      ])
      expect(partnerLinks(result)).toEqual(['ada + bram', 'cora + eli'])
    })

    it('put a couple above the middle of their children', () => {
      const result = layout(graph, 'ada', { up: 0 })
      const couple = (boxOf(result, 'ada').x + boxOf(result, 'bram').x) / 2
      const children = (boxOf(result, 'cora').x + boxOf(result, 'dov').x) / 2
      expect(children).toBeCloseTo(couple)
    })

    it('show as many generations as asked', () => {
      expect(rowOf(layout(graph, 'ada', { down: 1 }), 1)).toEqual(['cora', 'dov'])
      expect(layout(graph, 'ada', { down: 1 }).bounds.bottom).toBe(1)
      expect(rowOf(layout(graph, 'ada', { down: 3 }), 3)).toEqual(['hal'])
    })

    it('put a single parent above their children, with no placeholder for the other', () => {
      const single = treeBuilder()
      for (const id of ['ada', 'cora', 'dov']) single.person(id)
      single.family(['ada'], ['cora', 'dov'])
      const result = layout(single.graph(), 'ada', { up: 0 })
      expect(rowOf(result, 0)).toEqual(['ada'])
      expect(rowOf(result, 1)).toEqual(['cora', 'dov'])
      expect(childLinks(result)).toEqual(['ada > cora: birth', 'ada > dov: birth'])
      // Their line drops from their own box.
      expect(familyOf(result, 'ada')).toMatchObject({ x: 0 })
      expect(row(result, 1).map((box) => box.x)).toEqual([-0.5, 0.5])
      expectWellFormed(result)
    })

    it("drop one line from the middle of a couple's line to a bar over all their children", () => {
      const result = layout(graph, 'ada', { up: 0 })
      const family = familyOf(result, 'ada', 'bram')
      expect(family.x).toBe(0.5)
      expect(family.below).toBeUndefined()
      expect(childrenOf(result, family)).toEqual(['cora', 'dov'])
      expect(childrenOf(result, familyOf(result, 'cora', 'eli'))).toEqual(['fay'])
      expectWellFormed(result)
    })
  })

  describe('two partners', () => {
    const builder = treeBuilder()
    for (const id of ['nat', 'cha', 'ros', 's1', 's2', 'j1', 'j2']) builder.person(id)
    builder.family(['ros', 'nat'], ['j1', 'j2'], { year: 1757 })
    builder.family(['nat', 'cha'], ['s1', 's2'], { year: 1748 })
    const result = layout(builder.graph(), 'nat', { up: 0 })

    it('sit one on each side of the person: the first on the left, the second on the right', () => {
      expect(row(result, 0).map((box) => [shown(box), box.x])).toEqual([
        ['cha', -1],
        ['nat', 0],
        ['ros', 1],
      ])
      expect(partnersOf(result, 'nat', 'cha').below).toBeUndefined()
      expect(partnersOf(result, 'nat', 'ros').below).toBeUndefined()
      expectWellFormed(result)
    })

    it("each drop a line to their own children, who sit under that couple's side", () => {
      expect(row(result, 1).map((box) => [shown(box), box.x])).toEqual([
        ['s1', -1.5],
        ['s2', -0.5],
        ['j1', 0.5],
        ['j2', 1.5],
      ])
      const first = familyOf(result, 'cha', 'nat')
      const second = familyOf(result, 'nat', 'ros')
      expect([first.x, childrenOf(result, first)]).toEqual([-0.5, ['s1', 's2']])
      expect([second.x, childrenOf(result, second)]).toEqual([0.5, ['j1', 'j2']])
    })
  })

  describe('children with only the person recorded as a parent, beside partners', () => {
    const builder = treeBuilder()
    for (const id of ['ada', 'bram', 'cal', 'k0', 'k1', 'k2']) builder.person(id)
    builder.family(['ada', 'bram'], ['k1'])
    builder.family(['ada'], ['k0'])
    builder.family(['ada', 'cal'], ['k2'])
    const result = layout(builder.graph(), 'ada', { up: 0 })

    it("hang from the person's own box, between the partners' families", () => {
      expect(rowOf(result, 0)).toEqual(['bram', 'ada', 'cal'])
      expect(rowOf(result, 1)).toEqual(['k1', 'k0', 'k2'])
      expect(familyOf(result, 'ada')).toMatchObject({ x: 0 })
      expect(childrenOf(result, familyOf(result, 'ada'))).toEqual(['k0'])
      expect(childrenOf(result, familyOf(result, 'bram', 'ada'))).toEqual(['k1'])
      expect(childrenOf(result, familyOf(result, 'ada', 'cal'))).toEqual(['k2'])
      expectWellFormed(result)
    })
  })

  describe('several partners', () => {
    const builder = treeBuilder()
    for (const id of ['ada', 'bram', 'cal', 'dee', 'eve', 'c1', 'c2', 'c3', 'c4', 'c5'])
      builder.person(id)
    // File order: Bram, Cal, Dee, Eve. Marriage years: Dee 1845, Bram 1850, the others none.
    builder.family(['ada', 'bram'], ['c1', 'c5'], { year: 1850 })
    builder.family(['ada', 'cal'], ['c2'])
    builder.family(['dee', 'ada'], ['c3'], { year: 1845 })
    builder.family(['ada', 'eve'], ['c4'])
    const result = layout(builder.graph(), 'ada', { up: 0 })

    it('sit beside the person by marriage year, then file order: the first on the left', () => {
      expect(rowOf(result, 0)).toEqual(['dee', 'ada', 'bram', 'cal', 'eve'])
      expectWellFormed(result)
    })

    it('beyond the two beside the person, are joined by lines below the boxes, each at its own depth', () => {
      expect(row(result, 0).map((box) => [shown(box), box.x])).toEqual([
        ['dee', -1],
        ['ada', 0],
        ['bram', 1],
        ['cal', 3],
        ['eve', 4],
      ])
      expect(partnersOf(result, 'ada', 'dee').below).toBeUndefined()
      expect(partnersOf(result, 'ada', 'bram').below).toBeUndefined()
      expect(partnersOf(result, 'ada', 'cal').below).toBe(1)
      expect(partnersOf(result, 'ada', 'eve').below).toBe(2)
    })

    it("drop each family's line between the person and that partner, to that family's children", () => {
      expect(row(result, 1).map((box) => [shown(box), box.x])).toEqual([
        ['c3', -0.5],
        ['c1', 0.5],
        ['c5', 1.5],
        ['c2', 2.5],
        ['c4', 3.5],
      ])
      const families = [
        familyOf(result, 'dee', 'ada'),
        familyOf(result, 'ada', 'bram'),
        familyOf(result, 'ada', 'cal'),
        familyOf(result, 'ada', 'eve'),
      ]
      expect(
        families.map((family) => [family.x, family.below, childrenOf(result, family)]),
      ).toEqual([
        [-0.5, undefined, ['c3']],
        [0.5, undefined, ['c1', 'c5']],
        [2.5, 1, ['c2']],
        [3.5, 2, ['c4']],
      ])
    })

    it("have each family's children, half-siblings to the others, under it in the same order", () => {
      expect(rowOf(result, 1)).toEqual(['c3', 'c1', 'c5', 'c2', 'c4'])
      expect(childLinks(result)).toEqual([
        'ada > c1: birth',
        'ada > c2: birth',
        'ada > c3: birth',
        'ada > c4: birth',
        'ada > c5: birth',
        'bram > c1: birth',
        'bram > c5: birth',
        'cal > c2: birth',
        'dee > c3: birth',
        'eve > c4: birth',
      ])
      // From the person whose partners they are, whichever way round the family stores them.
      expect(partnerLinks(result)).toEqual(['ada + bram', 'ada + cal', 'ada + dee', 'ada + eve'])
    })

    it('include a remarried parent, seen from a child of the first marriage', () => {
      const child = layout(builder.graph(), 'c1', { up: 1, down: 0 })
      expect(rowOf(child, -1)).toEqual(['ada', 'bram'])
      // Only the family the child was born into is drawn above them.
      expect(childLinks(child)).toEqual(['ada > c1: birth', 'bram > c1: birth'])
    })
  })

  describe('same-sex partners', () => {
    const builder = treeBuilder()
    builder.person('ada', 'female')
    builder.person('bea', 'female')
    builder.person('cy', 'male')
    builder.family(['ada', 'bea'], ['cy'])
    const graph = builder.graph()

    it('are both parents, in the order stored', () => {
      const result = layout(graph, 'cy')
      expect(rowOf(result, -1)).toEqual(['ada', 'bea'])
      expect(childLinks(result).filter((link) => link.endsWith('> cy: birth'))).toEqual([
        'ada > cy: birth',
        'bea > cy: birth',
      ])
    })

    it('are partners, with their child below', () => {
      const result = layout(graph, 'ada', { up: 0 })
      expect(rowOf(result, 0)).toEqual(['ada', 'bea'])
      expect(rowOf(result, 1)).toEqual(['cy'])
      expect(partnerLinks(result)).toEqual(['ada + bea'])
    })
  })

  describe('a child in more than one family', () => {
    const builder = treeBuilder()
    for (const id of ['kit', 'ap1', 'ap2', 'bp1', 'bp2']) builder.person(id)
    // The adoptive family comes first in the file, so birth-first isn't file order.
    const adoptive = builder.family(['ap1', 'ap2'], [['kit', { ap1: 'adopted', ap2: 'adopted' }]])
    const birth = builder.family(['bp1', 'bp2'], ['kit'])
    const graph = builder.graph()

    it('shows the birth family above them, and reports the others', () => {
      const result = layout(graph, 'kit')
      expect(rowOf(result, -1)).toEqual(['bp1', 'bp2'])
      expect(result.boxes.some((box) => box.kind === 'person' && box.personId === 'ap1')).toBe(
        false,
      )
      expect(result.parentChoices).toEqual([{ personId: 'kit', shown: birth, others: [adoptive] }])
    })

    it('shows another family when it is chosen, with its relationships', () => {
      const result = layout(graph, 'kit', { parentFamilies: { kit: adoptive } })
      expect(rowOf(result, -1)).toEqual(['ap1', 'ap2'])
      expect(childLinks(result).filter((link) => link.endsWith('> kit: adopted'))).toEqual([
        'ap1 > kit: adopted',
        'ap2 > kit: adopted',
      ])
      expect(result.parentChoices).toEqual([{ personId: 'kit', shown: adoptive, others: [birth] }])
    })

    it("ignores a chosen family the person isn't a child of", () => {
      const result = layout(graph, 'kit', { parentFamilies: { kit: 'family-unknown' } })
      expect(rowOf(result, -1)).toEqual(['bp1', 'bp2'])
    })

    it('reports choices for ancestors too', () => {
      const deeper = treeBuilder()
      for (const id of ['kit', 'mum', 'dad', 'gp1', 'gp2', 'ag1']) deeper.person(id)
      deeper.family(['dad', 'mum'], ['kit'])
      const mumsBirth = deeper.family(['gp1', 'gp2'], ['mum'])
      const mumsFoster = deeper.family(['ag1'], [['mum', { ag1: 'foster' }]])
      const result = layout(deeper.graph(), 'kit')
      expect(result.parentChoices).toEqual([
        { personId: 'mum', shown: mumsBirth, others: [mumsFoster] },
      ])
    })
  })

  describe("connectors carry the child's relationship to each parent", () => {
    it.each<ChildRelationship>(['birth', 'adopted', 'step', 'foster', 'other', 'unknown'])(
      '%s',
      (relationship) => {
        const builder = treeBuilder()
        for (const id of ['mum', 'pat', 'kit']) builder.person(id)
        builder.family(['mum', 'pat'], [['kit', { pat: relationship }]])
        const graph = builder.graph()
        const expected = ['mum > kit: birth', `pat > kit: ${relationship}`]
        expect(childLinks(layout(graph, 'kit', { up: 1 }))).toEqual(
          expect.arrayContaining(expected) as unknown,
        )
        expect(childLinks(layout(graph, 'mum', { up: 0 }))).toEqual(expected)
      },
    )
  })

  describe('missing parents', () => {
    it('get a placeholder beside a known parent, in that family', () => {
      const builder = treeBuilder()
      builder.person('kit')
      builder.person('mum')
      const family = builder.family(['mum'], ['kit'])
      const result = layout(builder.graph(), 'kit', { up: 1 })
      expect(rowOf(result, -1)).toEqual(['mum', 'missing'])
      const placeholder = row(result, -1)[1]
      expect(placeholder).toMatchObject({ kind: 'missing-parent', familyId: family })
      expect(childLinks(result)).toEqual(['missing > kit: unknown', 'mum > kit: birth'])
      // The placeholder joins the line as a parent's box does.
      expect(partnersOf(result, 'mum', 'missing').familyId).toBe(family)
      expect(familyOf(result, 'mum', 'missing')).toMatchObject({ familyId: family, x: 0 })
      expectWellFormed(result)
    })

    it('get placeholders up to the last generation shown, and no further', () => {
      const builder = treeBuilder()
      for (const id of ['kit', 'mum', 'dad']) builder.person(id)
      builder.family(['dad', 'mum'], ['kit'])
      const result = layout(builder.graph(), 'kit', { up: 2 })
      expect(rowOf(result, -2)).toEqual(['missing', 'missing', 'missing', 'missing'])
      expect(row(result, -3)).toEqual([])
      expect(
        layout(builder.graph(), 'kit', { up: 1 }).boxes.some(
          (box) => box.kind === 'missing-parent',
        ),
      ).toBe(false)
    })
  })

  describe('someone reached by two paths', () => {
    it('appears in each place, marked as repeated, when cousins marry', () => {
      const builder = treeBuilder()
      for (const id of ['gp1', 'gp2', 'a', 'b', 'x', 'y', 'c', 'd', 'kit']) builder.person(id)
      builder.family(['gp1', 'gp2'], ['a', 'b'])
      builder.family(['a', 'x'], ['c'])
      builder.family(['b', 'y'], ['d'])
      builder.family(['c', 'd'], ['kit'])
      const result = layout(builder.graph(), 'kit')

      const people = result.boxes.filter((box) => box.kind === 'person')
      const of = (id: string) => people.filter((box) => box.personId === id)
      expect(of('gp1')).toHaveLength(2)
      expect(of('gp2')).toHaveLength(2)
      expect([...of('gp1'), ...of('gp2')].every((box) => box.repeated)).toBe(true)
      expect(
        people
          .filter((box) => box.repeated)
          .map((box) => box.personId)
          .sort(),
      ).toEqual(['gp1', 'gp1', 'gp2', 'gp2'])
      expectWellFormed(result)
    })

    it("doesn't hang when someone is their own ancestor", () => {
      const builder = treeBuilder()
      builder.person('a')
      builder.person('b')
      builder.family(['a'], ['b'])
      builder.family(['b'], ['a'])
      const result = layout(builder.graph(), 'a', { up: 4, down: 4 })
      const of = (id: string) =>
        result.boxes.filter((box) => box.kind === 'person' && box.personId === id)
      expect(of('a').length).toBeGreaterThan(1)
      expect(of('b').length).toBeGreaterThan(1)
      expect([...of('a'), ...of('b')].every((box) => box.kind === 'person' && box.repeated)).toBe(
        true,
      )
      expectWellFormed(result)
    })
  })

  describe('on generated trees', () => {
    it('never overlaps boxes or leaves a connector loose', () => {
      for (let seed = 1; seed <= 300; seed += 1) {
        const graph = randomTree(seed)
        const random = seededRandom(seed * 7919)
        const index = indexTree(graph)
        const focus = graph.people[Math.floor(random() * graph.people.length)]?.id ?? 'p0'
        const options: LayoutOptions = {
          up: Math.floor(random() * 6),
          down: Math.floor(random() * 5),
        }
        const result = layoutTree(index, focus, options)
        if (!result) throw new Error(`No layout for seed ${String(seed)}`)
        expectWellFormed(result)
      }
    })

    it('gives the same layout for the same tree, whatever order its people come in', () => {
      for (let seed = 1; seed <= 20; seed += 1) {
        const graph = randomTree(seed)
        const shuffled = { ...graph, people: [...graph.people].reverse() }
        const focus = graph.people[seed % graph.people.length]?.id ?? 'p0'
        expect(layout(shuffled, focus)).toEqual(layout(graph, focus))
        expect(layout(graph, focus)).toEqual(layout(graph, focus))
      }
    })
  })

  describe('on a 10,000-person tree', () => {
    const graph = largeTree(10_000)

    it('indexes the tree once, quickly', () => {
      const started = performance.now()
      indexTree(graph)
      expect(performance.now() - started).toBeLessThan(200)
    })

    it('lays out the default view in a few milliseconds', () => {
      const index = indexTree(graph)
      const random = seededRandom(42)
      const times: number[] = []
      for (let run = 0; run < 25; run += 1) {
        const focus = graph.people[Math.floor(random() * graph.people.length)]?.id ?? 'p0'
        const started = performance.now()
        layoutTree(index, focus)
        times.push(performance.now() - started)
      }
      times.sort((a, b) => a - b)
      expect(times[Math.floor(times.length / 2)]).toBeLessThan(5)
    })
  })
})
