import { describe, expect, it } from 'vitest'
import { treeBuilder } from '../testing/trees.ts'
import { nextBox } from './keyboard.ts'
import { indexTree, layoutTree, type TreeLayout } from './layout.ts'

// Arrow keys in the tree view (ADR 0010): up to a parent, down to a child, left and right to
// the next person in the row, which is a partner, sibling or cousin. Placeholders are skipped.

const builder = treeBuilder()
for (const id of ['gran', 'grandad', 'mum', 'dad', 'kid', 'sib']) builder.person(id)
builder.family(['gran', 'grandad'], ['mum'])
builder.family(['mum', 'dad'], ['kid', 'sib'])
const result = layoutTree(indexTree(builder.graph()), 'mum', { up: 2, down: 1 }) as TreeLayout

/** The key of a person's only box. */
function keyOf(personId: string): string {
  const box = result.boxes.find((each) => each.kind === 'person' && each.personId === personId)
  if (!box) throw new Error(`${personId} isn't shown`)
  return box.key
}

const personAt = (key: string | undefined) => {
  const box = result.boxes.find((each) => each.key === key)
  return box?.kind === 'person' ? box.personId : box?.kind
}

describe('nextBox', () => {
  it('goes up to the first parent', () => {
    expect(personAt(nextBox(result, keyOf('mum'), 'up'))).toBe('gran')
  })

  it('goes down to the first child', () => {
    expect(personAt(nextBox(result, keyOf('mum'), 'down'))).toBe('kid')
    expect(personAt(nextBox(result, keyOf('grandad'), 'down'))).toBe('mum')
  })

  it('goes left and right to the next person in the row', () => {
    expect(personAt(nextBox(result, keyOf('mum'), 'right'))).toBe('dad')
    expect(personAt(nextBox(result, keyOf('dad'), 'left'))).toBe('mum')
    expect(personAt(nextBox(result, keyOf('kid'), 'right'))).toBe('sib')
    expect(personAt(nextBox(result, keyOf('gran'), 'right'))).toBe('grandad')
  })

  it('goes from a partner down to their child', () => {
    expect(personAt(nextBox(result, keyOf('dad'), 'down'))).toBe('kid')
  })

  it('stays put at an edge, or when only placeholders lie that way', () => {
    // Gran's parents aren't recorded: up from her are placeholders only.
    expect(nextBox(result, keyOf('gran'), 'up')).toBeUndefined()
    expect(nextBox(result, keyOf('kid'), 'down')).toBeUndefined()
    expect(nextBox(result, keyOf('mum'), 'left')).toBeUndefined()
    expect(nextBox(result, keyOf('sib'), 'right')).toBeUndefined()
  })
})

describe('nextBox, with placeholders for editors (#91)', () => {
  const kind = (key: string | undefined) => result.boxes.find((each) => each.key === key)?.kind

  it("goes up to a parent who isn't recorded, and back down to their child", () => {
    const up = nextBox(result, keyOf('gran'), 'up', { placeholders: true })
    expect(kind(up)).toBe('missing-parent')
    expect(personAt(nextBox(result, up ?? '', 'down', { placeholders: true }))).toBe('gran')
  })

  it('goes along a row through placeholders', () => {
    const up = nextBox(result, keyOf('gran'), 'up', { placeholders: true }) ?? ''
    const right = nextBox(result, up, 'right', { placeholders: true })
    expect(kind(right)).toBe('missing-parent')
    expect(right).not.toBe(up)
  })
})

describe('nextBox, with a partner on each side (#154)', () => {
  const two = treeBuilder()
  for (const id of ['nat', 'cha', 'ros', 's1', 's2', 'j1']) two.person(id)
  two.family(['nat', 'cha'], ['s1', 's2'], { year: 1748 })
  two.family(['nat', 'ros'], ['j1'], { year: 1757 })
  const layout = layoutTree(indexTree(two.graph()), 'nat', { up: 0, down: 1 }) as TreeLayout
  const key = (personId: string) =>
    layout.boxes.find((box) => box.kind === 'person' && box.personId === personId)?.key ?? ''
  const at = (found: string | undefined) => {
    const box = layout.boxes.find((each) => each.key === found)
    return box?.kind === 'person' ? box.personId : undefined
  }

  it('goes left to the first partner and right to the second', () => {
    expect(at(nextBox(layout, key('nat'), 'left'))).toBe('cha')
    expect(at(nextBox(layout, key('nat'), 'right'))).toBe('ros')
  })

  it("goes down to the leftmost child, or to a partner's own first child", () => {
    expect(at(nextBox(layout, key('nat'), 'down'))).toBe('s1')
    expect(at(nextBox(layout, key('ros'), 'down'))).toBe('j1')
  })

  it('goes up from a child to the parent on the left', () => {
    expect(at(nextBox(layout, key('s2'), 'up'))).toBe('cha')
    expect(at(nextBox(layout, key('j1'), 'up'))).toBe('nat')
  })
})
