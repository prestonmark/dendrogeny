import type { TreeGraph } from '@dendrogeny/domain'
import { describe, expect, it } from 'vitest'
import {
  boxOf,
  childLinks,
  childrenOf,
  expectWellFormed,
  familyOf,
  partnersOf,
  row,
  rowOf,
  shown,
  shownAt,
} from '../testing/layouts.ts'
import { largeTree, randomTree, seededRandom, treeBuilder } from '../testing/trees.ts'
import {
  FAMILY_DEFAULT_DOWN,
  FAMILY_DEFAULT_UP,
  FAMILY_MAX_GENERATIONS,
  layoutFamily,
} from './family-layout.ts'
import { indexTree, type LayoutBox, type LayoutOptions, type TreeLayout } from './layout.ts'

// Whole family (ADR 0013, #157): the person's blood relatives within a number of generations,
// each with their partners. Pure functions, as the hourglass's are (#84): x is in box widths,
// with the person at 0, and generation is the row, ancestors above (negative).

function layout(graph: TreeGraph, focus: string, options?: LayoutOptions): TreeLayout {
  const result = layoutFamily(indexTree(graph), focus, options)
  if (!result) throw new Error(`No layout for ${focus}`)
  return result
}

/** Who is shown, whatever the row. */
const everyone = (result: TreeLayout) => result.boxes.map(shown)

/** The people in a row, left to right, leaving out anyone not named. */
const orderOf = (result: TreeLayout, generation: number, names: string[]) =>
  rowOf(result, generation).filter((name) => names.includes(name))

const x = (result: TreeLayout, personId: string) => boxOf(result, personId).x

/** The boxes in a row strictly between two people's boxes. */
function between(result: TreeLayout, a: LayoutBox, b: LayoutBox): LayoutBox[] {
  const [left, right] = [Math.min(a.x, b.x), Math.max(a.x, b.x)]
  return row(result, a.generation).filter((box) => box.x > left && box.x < right)
}

/** The markers for children left out, as "parent + parent: count". */
const hiddenOf = (result: TreeLayout) =>
  result.hidden
    .map(
      (marker) =>
        `${marker.parents.map((key) => shownAt(result, key)).join(' + ')}: ${String(marker.count)}`,
    )
    .sort()

/**
 * A made-up family around "you", three generations each way:
 *
 *   grandpa + grandma          pop + nana            grandma later married walter: bob
 *   aunt (+ auntPartner), uncle, dad    mum, mumSister (+ msPartner)
 *   cousin1, cousin2    halfSib (dad + ex)   sibling, you (+ partner), brother    cousin3
 *   kid (adopted by partner, + kidPartner)   nephew (brother alone)
 *   grandkid
 */
function larks() {
  const builder = treeBuilder()
  const add = (...ids: string[]) => ids.map((id) => builder.person(id))
  add('grandpa', 'grandma', 'walter', 'bob', 'pop', 'nana')
  add('aunt', 'auntPartner', 'uncle', 'dad', 'ex', 'mum', 'mumSister', 'msPartner')
  add('cousin1', 'cousin2', 'halfSib', 'sibling', 'you', 'partner', 'brother', 'cousin3')
  add('kid', 'kidPartner', 'nephew', 'grandkid')
  builder.family(['grandpa', 'grandma'], ['aunt', 'dad', 'uncle'], { year: 1940 })
  builder.family(['grandma', 'walter'], ['bob'], { year: 1960 })
  builder.family(['pop', 'nana'], ['mum', 'mumSister'])
  builder.family(['aunt', 'auntPartner'], ['cousin1', 'cousin2'])
  builder.family(['mumSister', 'msPartner'], ['cousin3'])
  builder.family(['dad', 'ex'], ['halfSib'], { year: 1965 })
  builder.family(['dad', 'mum'], ['sibling', 'you', 'brother'], { year: 1970 })
  builder.family(['you', 'partner'], [['kid', { partner: 'adopted' }]])
  builder.family(['kid', 'kidPartner'], ['grandkid'])
  builder.family(['brother'], ['nephew'])
  return builder
}

describe('layoutFamily', () => {
  it('shows 2 generations up and 2 down by default, and at most 4 each way', () => {
    expect([FAMILY_DEFAULT_UP, FAMILY_DEFAULT_DOWN, FAMILY_MAX_GENERATIONS]).toEqual([2, 2, 4])
    const result = layout(larks().graph(), 'you')
    expect([result.bounds.top, result.bounds.bottom]).toEqual([-2, 2])
    expect(x(result, 'you')).toBe(0)
    expectWellFormed(result)

    const builder = treeBuilder()
    const line = Array.from({ length: 12 }, (_, index) => builder.person(`g${String(index)}`))
    line.slice(1).forEach((child, index) => builder.family([line[index] ?? ''], [child]))
    const deep = layout(builder.graph(), 'g6', { up: 10, down: 10 })
    expect([deep.bounds.top, deep.bounds.bottom]).toEqual([-4, 4])
  })

  it('gives nothing for someone not in the tree', () => {
    expect(layoutFamily(indexTree(larks().graph()), 'nobody')).toBeUndefined()
  })

  it('puts one person alone at the center, with placeholders for both missing parents', () => {
    const builder = treeBuilder()
    builder.person('me')
    const result = layout(builder.graph(), 'me')
    expect(rowOf(result, -1)).toEqual(['missing', 'missing'])
    expect(rowOf(result, 0)).toEqual(['me'])
    expect(result.hidden).toEqual([])
    expectWellFormed(result)
  })

  describe('around you', () => {
    const result = layout(larks().graph(), 'you')

    it('puts your brothers and sisters beside you under your parents, in the order recorded', () => {
      expect(childrenOf(result, familyOf(result, 'dad', 'mum'))).toEqual([
        'sibling',
        'you',
        'brother',
      ])
    })

    it('keeps your parents side by side, with nobody between them', () => {
      const dad = boxOf(result, 'dad')
      const mum = boxOf(result, 'mum')
      expect(dad.x).toBeLessThan(mum.x)
      expect(between(result, dad, mum)).toEqual([])
      expect(partnersOf(result, 'dad', 'mum').below).toBeUndefined()
    })

    it("puts a parent's other family on their outer side, with your half-brothers and sisters", () => {
      expect(x(result, 'ex')).toBeLessThan(x(result, 'dad'))
      expect(childrenOf(result, familyOf(result, 'ex', 'dad'))).toEqual(['halfSib'])
      expect(x(result, 'halfSib')).toBeLessThan(x(result, 'sibling'))
    })

    it("puts each parent's brothers and sisters on that parent's side, the parent nearest the other", () => {
      expect(orderOf(result, -1, ['aunt', 'uncle', 'dad', 'mum', 'mumSister'])).toEqual([
        'aunt',
        'uncle',
        'dad',
        'mum',
        'mumSister',
      ])
      expect(childrenOf(result, familyOf(result, 'grandpa', 'grandma'))).toEqual([
        'aunt',
        'uncle',
        'dad',
      ])
      expect(childrenOf(result, familyOf(result, 'pop', 'nana'))).toEqual(['mum', 'mumSister'])
    })

    it('puts grandparents above each parent, each side on its own side', () => {
      expect(rowOf(result, -2)).toEqual(['grandpa', 'grandma', 'walter', 'pop', 'nana'])
    })

    it('hangs cousins below their parents, on that side', () => {
      expect(childrenOf(result, familyOf(result, 'aunt', 'auntPartner'))).toEqual([
        'cousin1',
        'cousin2',
      ])
      expect(childrenOf(result, familyOf(result, 'mumSister', 'msPartner'))).toEqual(['cousin3'])
      expect(orderOf(result, 0, ['cousin1', 'cousin2', 'halfSib', 'sibling', 'cousin3'])).toEqual([
        'cousin1',
        'cousin2',
        'halfSib',
        'sibling',
        'cousin3',
      ])
    })

    it('shows partners beside blood relatives', () => {
      for (const [a, b] of [
        ['aunt', 'auntPartner'],
        ['mumSister', 'msPartner'],
        ['you', 'partner'],
        ['kid', 'kidPartner'],
      ] as const) {
        expect(Math.abs(x(result, a) - x(result, b))).toBe(1)
        expect(partnersOf(result, a, b).below).toBeUndefined()
      }
    })

    it('shows your children and grandchildren, and your nieces and nephews', () => {
      expect(childrenOf(result, familyOf(result, 'you', 'partner'))).toEqual(['kid'])
      expect(childrenOf(result, familyOf(result, 'brother'))).toEqual(['nephew'])
      expect(childrenOf(result, familyOf(result, 'kid', 'kidPartner'))).toEqual(['grandkid'])
    })

    it("carries each child's relationship to each parent", () => {
      expect(childLinks(result)).toContain('partner > kid: adopted')
      expect(childLinks(result)).toContain('you > kid: birth')
    })

    it('says who is an ancestor, a descendant, another blood relative or a partner', () => {
      const roles = Object.fromEntries(
        result.boxes.flatMap((box) => (box.kind === 'person' ? [[box.personId, box.role]] : [])),
      )
      expect(roles).toMatchObject({
        you: 'focus',
        dad: 'ancestor',
        grandma: 'ancestor',
        kid: 'descendant',
        grandkid: 'descendant',
        sibling: 'relative',
        halfSib: 'relative',
        aunt: 'relative',
        cousin1: 'relative',
        nephew: 'relative',
        partner: 'partner',
        ex: 'partner',
        walter: 'partner',
        auntPartner: 'partner',
      })
    })

    it('is well formed', () => {
      expectWellFormed(result)
    })
  })

  describe('generations', () => {
    it('with 1 up, shows parents, brothers and sisters, and half-siblings, but no grandparents', () => {
      const result = layout(larks().graph(), 'you', { up: 1 })
      expect(rowOf(result, -1)).toEqual(['ex', 'dad', 'mum'])
      expect(orderOf(result, 0, ['halfSib', 'sibling', 'you', 'brother'])).toHaveLength(4)
      for (const name of ['grandpa', 'aunt', 'cousin1', 'cousin3']) {
        expect(everyone(result)).not.toContain(name)
      }
      expectWellFormed(result)
    })

    it('with 3 up, adds great-grandparents, great-aunts and great-uncles, and second cousins', () => {
      const builder = larks()
      builder.person('gg1')
      builder.person('gg2')
      builder.person('greatUncle')
      builder.person('guPartner')
      builder.person('parentsCousin')
      builder.person('secondCousin')
      builder.family(['gg1', 'gg2'], ['greatUncle', 'grandpa'])
      builder.family(['greatUncle', 'guPartner'], ['parentsCousin'])
      builder.family(['parentsCousin'], ['secondCousin'])
      const result = layout(builder.graph(), 'you', { up: 3 })
      expect(childrenOf(result, familyOf(result, 'gg1', 'gg2'))).toEqual(['greatUncle', 'grandpa'])
      expect(childrenOf(result, familyOf(result, 'parentsCousin'))).toEqual(['secondCousin'])
      expect(x(result, 'parentsCousin')).toBeLessThan(x(result, 'aunt'))
      expect(x(result, 'secondCousin')).toBeLessThan(x(result, 'cousin1'))
      expectWellFormed(result)
    })

    it('stops every branch at the same row below', () => {
      const one = layout(larks().graph(), 'you', { down: 1 })
      expect(one.bounds.bottom).toBe(1)
      expect(everyone(one)).toEqual(expect.arrayContaining(['kid', 'nephew']))
      expect(everyone(one)).not.toContain('grandkid')

      const none = layout(larks().graph(), 'you', { down: 0 })
      expect(none.bounds.bottom).toBe(0)
      expect(everyone(none)).not.toContain('kid')
      expect(everyone(none)).not.toContain('nephew')
      expectWellFormed(none)
    })
  })

  describe('between your parents (#157)', () => {
    it("shows a grandparent's other partner there, leaves out their children, and marks where", () => {
      const result = layout(larks().graph(), 'you')
      expect(x(result, 'walter')).toBeGreaterThan(x(result, 'grandma'))
      expect(everyone(result)).not.toContain('bob')
      expect(hiddenOf(result)).toEqual(['grandma + walter: 1'])
    })

    it('shows great-aunts and great-uncles there without their children, and marks where', () => {
      const builder = larks()
      for (const id of ['gm1', 'gm2', 'greatAunt', 'gaPartner', 'gaChild']) builder.person(id)
      builder.family(['gm1', 'gm2'], ['grandma', 'greatAunt'])
      builder.family(['greatAunt', 'gaPartner'], ['gaChild'])
      const result = layout(builder.graph(), 'you', { up: 3 })
      expect(childrenOf(result, familyOf(result, 'gm1', 'gm2'))).toEqual(['grandma', 'greatAunt'])
      expect(partnersOf(result, 'greatAunt', 'gaPartner').below).toBeUndefined()
      expect(everyone(result)).not.toContain('gaChild')
      expect(hiddenOf(result)).toEqual(['grandma + walter: 1', 'greatAunt + gaPartner: 1'])
      const dad = boxOf(result, 'dad')
      expect(between(result, dad, boxOf(result, 'mum'))).toEqual([])
      expectWellFormed(result)
    })

    it("shows a grandparent's other family in full on the outer side", () => {
      const builder = larks()
      builder.person('firstWife')
      builder.person('halfAunt')
      builder.family(['grandpa', 'firstWife'], ['halfAunt'], { year: 1935 })
      const result = layout(builder.graph(), 'you')
      expect(x(result, 'firstWife')).toBeLessThan(x(result, 'grandpa'))
      expect(childrenOf(result, familyOf(result, 'firstWife', 'grandpa'))).toEqual(['halfAunt'])
      expect(x(result, 'halfAunt')).toBeLessThan(x(result, 'aunt'))
      expect(hiddenOf(result)).toEqual(['grandma + walter: 1'])
      expectWellFormed(result)
    })
  })

  describe('missing parents', () => {
    it('get placeholders in your direct line only', () => {
      const builder = treeBuilder()
      for (const id of ['me', 'dad', 'mum', 'nana', 'mumSister', 'cousin']) builder.person(id)
      builder.family(['dad', 'mum'], ['me'])
      builder.family(['nana'], ['mum', 'mumSister'])
      builder.family(['mumSister'], ['cousin'])
      const result = layout(builder.graph(), 'me')
      expect(rowOf(result, -2)).toEqual(['missing', 'missing', 'nana', 'missing'])
      expect(childrenOf(result, familyOf(result, 'nana', 'missing'))).toEqual(['mum', 'mumSister'])
      expect(childrenOf(result, familyOf(result, 'mumSister'))).toEqual(['cousin'])
      expect(rowOf(result, -1)).not.toContain('missing')
      expectWellFormed(result)
    })
  })

  describe('a child in more than one family', () => {
    const builder = larks()
    builder.person('adopter1')
    builder.person('adopter2')
    const adoptive = builder.family(
      ['adopter1', 'adopter2'],
      [['you', { adopter1: 'adopted', adopter2: 'adopted' }]],
    )
    const graph = builder.graph()

    it('shows the birth family above them, and reports the others', () => {
      const result = layout(graph, 'you')
      expect(rowOf(result, -1)).toContain('dad')
      expect(result.parentChoices).toContainEqual({
        personId: 'you',
        shown: 'family-7',
        others: [adoptive],
      })
    })

    it('shows another family when it is chosen', () => {
      const result = layout(graph, 'you', { parentFamilies: { you: adoptive } })
      expect(childrenOf(result, familyOf(result, 'adopter1', 'adopter2'))).toEqual(['you'])
      expect(everyone(result)).not.toContain('dad')
      expectWellFormed(result)
    })
  })

  describe('someone reached by two paths', () => {
    it('appears in each place, marked as repeated, when cousins marry', () => {
      const builder = treeBuilder()
      for (const id of ['gg1', 'gg2', 'grandpa', 'grandma', 'pop', 'nana', 'dad', 'mum', 'me']) {
        builder.person(id)
      }
      builder.family(['gg1', 'gg2'], ['grandpa', 'nana'])
      builder.family(['grandpa', 'grandma'], ['dad'])
      builder.family(['pop', 'nana'], ['mum'])
      builder.family(['dad', 'mum'], ['me'])
      const result = layout(builder.graph(), 'me', { up: 3 })
      const ggs = result.boxes.filter((box) => box.kind === 'person' && box.personId === 'gg1')
      expect(ggs.length).toBeGreaterThan(1)
      expect(ggs.every((box) => box.kind === 'person' && box.repeated)).toBe(true)
      expectWellFormed(result)
    })

    it("doesn't hang when someone is their own ancestor", () => {
      const builder = treeBuilder()
      for (const id of ['a', 'b', 'c', 'd']) builder.person(id)
      builder.family(['a', 'b'], ['c'])
      builder.family(['c', 'd'], ['a'])
      const result = layout(builder.graph(), 'c', { up: 4, down: 4 })
      expectWellFormed(result)
    })
  })

  describe('on generated trees', () => {
    it('never overlaps boxes, shares a line or puts anyone between a direct-line couple', () => {
      for (let seed = 1; seed <= 300; seed += 1) {
        const graph = randomTree(seed)
        const random = seededRandom(seed * 7919)
        const focus = graph.people[Math.floor(random() * graph.people.length)]?.id ?? 'p0'
        const up = Math.floor(random() * 5)
        const down = Math.floor(random() * 5)
        const result = layoutFamily(indexTree(graph), focus, { up, down })
        if (!result) throw new Error(`No layout for seed ${String(seed)}`)
        expectWellFormed(result)
        expect(result.bounds.top).toBeGreaterThanOrEqual(-up)
        expect(result.bounds.bottom).toBeLessThanOrEqual(down)

        // Your parents, and theirs, sit side by side with nobody between.
        const byKey = new Map(result.boxes.map((box) => [box.key, box]))
        const direct = (key: string) => {
          const box = byKey.get(key)
          return (
            box?.kind === 'missing-parent' || (box?.kind === 'person' && box.role === 'ancestor')
          )
        }
        for (const connector of result.connectors) {
          if (connector.kind !== 'children' || connector.parents.length !== 2) continue
          if (!connector.parents.every(direct)) continue
          const [first, second] = connector.parents.map((key) => byKey.get(key))
          if (!first || !second) throw new Error('A connector names a box that is not there')
          expect(between(result, first, second)).toEqual([])
        }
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
    it('lays out the default view in a few milliseconds', () => {
      const graph = largeTree(10_000)
      const index = indexTree(graph)
      const random = seededRandom(42)
      const times: number[] = []
      for (let run = 0; run < 25; run += 1) {
        const focus = graph.people[Math.floor(random() * graph.people.length)]?.id ?? 'p0'
        const started = performance.now()
        layoutFamily(index, focus)
        times.push(performance.now() - started)
      }
      times.sort((a, b) => a - b)
      expect(times[Math.floor(times.length / 2)]).toBeLessThan(5)
    })
  })
})
