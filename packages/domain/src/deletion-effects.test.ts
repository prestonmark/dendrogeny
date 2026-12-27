import { describe, expect, it } from 'vitest'
import { personDeletionEffects } from './deletion-effects.ts'
import type { TreeGraph } from './tree-graph.ts'

// What else changes when a person is deleted (#90), as the API's cascades do it (ADR 0009):
// they leave every family they're in, and a family left with no one is deleted. Made-up people.

const id = (n: number) => `88888888-8888-4888-8888-${String(n).padStart(12, '0')}`
const HAZEL = id(1)
const OAK = id(2)
const ELM = id(3)
const ROWAN = id(4)
const WILLOW = id(5)
const BIRCH = id(6)
const LONE = id(7)
const F_PARENTS = id(101)
const F_ROWAN = id(102)
const F_ALONE = id(103)
const F_SINGLE_PARENT = id(104)

const person = (personId: string) => ({ id: personId, sex: 'unknown' as const, name: '' })

const GRAPH: TreeGraph = {
  treeVersion: 3,
  people: [HAZEL, OAK, ELM, ROWAN, WILLOW, BIRCH, LONE].map(person),
  families: [
    // Hazel's parents, with her and her brother.
    { id: F_PARENTS, partners: [OAK, ELM], children: [{ personId: HAZEL }, { personId: BIRCH }] },
    // Hazel and Rowan, with their daughter.
    { id: F_ROWAN, partners: [HAZEL, ROWAN], children: [{ personId: WILLOW }] },
    // A family of Hazel's alone: a partner never named, and no children.
    { id: F_ALONE, partners: [HAZEL], children: [] },
    // Lone is the only child of a family with no recorded parents.
    { id: F_SINGLE_PARENT, partners: [], children: [{ personId: LONE }] },
  ],
}

describe('personDeletionEffects', () => {
  it('lists each family the person leaves, with who stays in it', () => {
    expect(personDeletionEffects(GRAPH, HAZEL)).toEqual({
      asPartner: [
        { familyId: F_ROWAN, partners: [ROWAN], children: [WILLOW], deleted: false },
        { familyId: F_ALONE, partners: [], children: [], deleted: true },
      ],
      asChild: [{ familyId: F_PARENTS, parents: [OAK, ELM], siblings: [BIRCH], deleted: false }],
    })
  })

  it('deletes a family once its only member goes', () => {
    expect(personDeletionEffects(GRAPH, LONE)).toEqual({
      asPartner: [],
      asChild: [{ familyId: F_SINGLE_PARENT, parents: [], siblings: [], deleted: true }],
    })
  })

  it('keeps a family that still has a partner or a child', () => {
    const effects = personDeletionEffects(GRAPH, ROWAN)
    expect(effects.asPartner).toEqual([
      { familyId: F_ROWAN, partners: [HAZEL], children: [WILLOW], deleted: false },
    ])
    expect(personDeletionEffects(GRAPH, WILLOW).asChild).toEqual([
      { familyId: F_ROWAN, parents: [HAZEL, ROWAN], siblings: [], deleted: false },
    ])
  })

  it('finds nothing for someone in no family, or not in the tree', () => {
    const graph: TreeGraph = { ...GRAPH, people: [...GRAPH.people, person(id(9))] }
    expect(personDeletionEffects(graph, id(9))).toEqual({ asPartner: [], asChild: [] })
    expect(personDeletionEffects(GRAPH, id(99))).toEqual({ asPartner: [], asChild: [] })
  })
})
