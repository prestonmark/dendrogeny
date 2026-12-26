import type { TreeGraph, TreeSummary } from '@dendrogeny/domain'
import { describe, expect, it } from 'vitest'
import { startPerson } from './start-person.ts'

// Which person the tree view opens on (ADR 0010): the one in the address, then you ("This is
// me"), then the tree's home person, then the first person in the graph. A link to someone
// no longer in the tree counts as unset.

const [ADA, BRAM, CORA, GONE] = [
  '11111111-1111-4111-8111-111111111111',
  '22222222-2222-4222-8222-222222222222',
  '33333333-3333-4333-8333-333333333333',
  '99999999-9999-4999-8999-999999999999',
]

const graph: TreeGraph = {
  treeVersion: 1,
  people: [ADA, BRAM, CORA].map((id) => ({ id, sex: 'unknown', name: id })),
  families: [],
}

const tree = (
  links: Partial<Pick<TreeSummary, 'personId' | 'homePersonId'>> = {},
): TreeSummary => ({
  treeId: 'tree-a',
  name: 'Ash Family',
  role: 'viewer',
  ...links,
})

describe('startPerson', () => {
  it('opens on the person in the address first', () => {
    expect(startPerson(graph, tree({ personId: BRAM, homePersonId: CORA }), ADA)).toBe(ADA)
  })

  it('then on you', () => {
    expect(startPerson(graph, tree({ personId: BRAM, homePersonId: CORA }), undefined)).toBe(BRAM)
  })

  it('then on the home person', () => {
    expect(startPerson(graph, tree({ homePersonId: CORA }), undefined)).toBe(CORA)
  })

  it('then on the first person in the graph', () => {
    expect(startPerson(graph, tree(), undefined)).toBe(ADA)
  })

  it('skips anyone no longer in the tree', () => {
    expect(startPerson(graph, tree({ personId: GONE, homePersonId: CORA }), GONE)).toBe(CORA)
    expect(startPerson(graph, tree({ personId: GONE, homePersonId: GONE }), undefined)).toBe(ADA)
  })

  it('has no one to open on in an empty tree', () => {
    expect(startPerson({ ...graph, people: [] }, tree({ personId: ADA }), ADA)).toBeUndefined()
  })
})
