import { describe, expect, it } from 'vitest'
import type { Family } from './records.ts'
import {
  alreadyRelated,
  familyRemovedBy,
  linkOptions,
  linkProblem,
  linkRelativeChanges,
  setChildRelationship,
  unlinkChanges,
} from './relative-links.ts'
import type { TreeGraph } from './tree-graph.ts'

// Linking people already in the tree, unlinking them, and saying how each child relates to
// each parent (#92). Made-up people.

const id = (n: number) => `92929292-9292-4929-8929-${String(n).padStart(12, '0')}`
const HAZEL = id(1)
const OAK = id(2)
const ELM = id(3)
const BIRCH = id(4)
const ROWAN = id(5)
const WILLOW = id(6)
const FERN = id(7)
const GRAN = id(8)
const LONE = id(9)
const F_PARENTS = id(101)
const F_ROWAN = id(102)
const F_HAZEL_ALONE = id(103)
const F_GRAN = id(104)
const NEW_FAMILY = id(150)

const person = (personId: string) => ({ id: personId, sex: 'unknown' as const, name: '' })

/**
 * Gran is Oak's mother. Oak and Elm are Hazel's and Birch's parents. Hazel has Willow with
 * Rowan, and Fern with no other parent recorded. Lone is in no family.
 */
const GRAPH: TreeGraph = {
  treeVersion: 9,
  people: [HAZEL, OAK, ELM, BIRCH, ROWAN, WILLOW, FERN, GRAN, LONE].map(person),
  families: [
    { id: F_GRAN, partners: [GRAN], children: [{ personId: OAK }] },
    { id: F_PARENTS, partners: [OAK, ELM], children: [{ personId: HAZEL }, { personId: BIRCH }] },
    { id: F_ROWAN, partners: [HAZEL, ROWAN], children: [{ personId: WILLOW }] },
    { id: F_HAZEL_ALONE, partners: [HAZEL], children: [{ personId: FERN }] },
  ],
}

describe('linkOptions', () => {
  it('offers the places a new relative could go, for someone already in the tree', () => {
    expect(linkOptions(GRAPH, FERN, 'parent', ROWAN)).toEqual([
      { familyId: F_HAZEL_ALONE, partners: [HAZEL], children: [FERN] },
      { partners: [], children: [FERN] },
    ])
    expect(linkOptions(GRAPH, HAZEL, 'sibling', LONE)).toEqual([
      { familyId: F_PARENTS, partners: [OAK, ELM], children: [HAZEL, BIRCH], sibling: 'full' },
      { partners: [OAK], children: [], sibling: 'half' },
      { partners: [ELM], children: [], sibling: 'half' },
    ])
  })

  it('leaves out a family they are already in', () => {
    // Willow is already in the family with Rowan, as Fern's half sister.
    expect(linkOptions(GRAPH, FERN, 'sibling', WILLOW)).toEqual([
      { familyId: F_HAZEL_ALONE, partners: [HAZEL], children: [FERN], sibling: 'full' },
    ])
  })

  it('offers nothing when they are already related that way, or are the same person', () => {
    expect(linkOptions(GRAPH, HAZEL, 'parent', OAK)).toEqual([])
    expect(linkOptions(GRAPH, HAZEL, 'partner', ROWAN)).toEqual([])
    expect(linkOptions(GRAPH, HAZEL, 'child', WILLOW)).toEqual([])
    expect(linkOptions(GRAPH, HAZEL, 'sibling', BIRCH)).toEqual([])
    expect(linkOptions(GRAPH, HAZEL, 'child', HAZEL)).toEqual([])
  })
})

describe('alreadyRelated', () => {
  it('says when the other person is already that relative', () => {
    expect(alreadyRelated(GRAPH, HAZEL, 'parent', OAK)).toBe(true)
    expect(alreadyRelated(GRAPH, HAZEL, 'partner', ROWAN)).toBe(true)
    expect(alreadyRelated(GRAPH, HAZEL, 'child', FERN)).toBe(true)
    // Siblings share a family as children.
    expect(alreadyRelated(GRAPH, HAZEL, 'sibling', BIRCH)).toBe(true)
    expect(alreadyRelated(GRAPH, FERN, 'sibling', WILLOW)).toBe(false)
    expect(alreadyRelated(GRAPH, HAZEL, 'child', OAK)).toBe(false)
  })
})

describe('linkProblem', () => {
  it('refuses a link that would make someone their own ancestor', () => {
    const intoRowan = { familyId: F_ROWAN, partners: [HAZEL, ROWAN], children: [WILLOW] }
    // Hazel's father, or grandmother, as her child.
    expect(linkProblem(GRAPH, 'child', intoRowan, OAK)).toBe('own-ancestor')
    expect(linkProblem(GRAPH, 'child', intoRowan, GRAN)).toBe('own-ancestor')
    // Hazel's daughter as her parent.
    expect(linkProblem(GRAPH, 'parent', { partners: [], children: [HAZEL] }, WILLOW)).toBe(
      'own-ancestor',
    )
  })

  it('allows links that close no loop, odd or not', () => {
    // Hazel's grandmother as Fern's other parent.
    expect(
      linkProblem(
        GRAPH,
        'partner',
        { familyId: F_HAZEL_ALONE, partners: [HAZEL], children: [FERN] },
        GRAN,
      ),
    ).toBeUndefined()
    expect(linkProblem(GRAPH, 'child', { partners: [LONE], children: [] }, HAZEL)).toBeUndefined()
    expect(
      linkProblem(GRAPH, 'sibling', { partners: [ELM], children: [], sibling: 'half' }, LONE),
    ).toBeUndefined()
  })
})

describe('linkRelativeChanges', () => {
  const HAZEL_ALONE: Family = {
    id: F_HAZEL_ALONE,
    partners: [HAZEL],
    children: [{ personId: FERN }],
    notes: ['A note the graph leaves out.'],
    version: 2,
  }

  it('joins them to a family as a partner or child, keeping the rest of it', () => {
    expect(
      linkRelativeChanges(
        'parent',
        { familyId: F_HAZEL_ALONE, partners: [HAZEL], children: [FERN] },
        ROWAN,
        { family: HAZEL_ALONE, newFamilyId: NEW_FAMILY },
      ),
    ).toEqual([
      {
        action: 'update',
        type: 'family',
        version: 2,
        record: {
          id: F_HAZEL_ALONE,
          partners: [HAZEL, ROWAN],
          children: [{ personId: FERN }],
          notes: ['A note the graph leaves out.'],
        },
      },
    ])
  })

  it('starts a family with them in it, creating no one', () => {
    expect(
      linkRelativeChanges('child', { partners: [LONE], children: [] }, HAZEL, {
        newFamilyId: NEW_FAMILY,
      }),
    ).toEqual([
      {
        action: 'create',
        type: 'family',
        record: { id: NEW_FAMILY, partners: [LONE], children: [{ personId: HAZEL }] },
      },
    ])
  })

  it('gives nothing when the family no longer fits', () => {
    expect(
      linkRelativeChanges(
        'partner',
        { familyId: F_HAZEL_ALONE, partners: [HAZEL], children: [FERN] },
        LONE,
        { family: { ...HAZEL_ALONE, partners: [HAZEL, ROWAN] }, newFamilyId: NEW_FAMILY },
      ),
    ).toBeUndefined()
  })
})

describe('unlinkChanges', () => {
  const ROWAN_FAMILY: Family = {
    id: F_ROWAN,
    partners: [HAZEL, ROWAN],
    children: [
      { personId: WILLOW, relationships: { [ROWAN]: 'step' } },
      { personId: FERN, relationships: { [ROWAN]: 'adopted', [HAZEL]: 'foster' } },
    ],
    events: [{ type: 'marriage', place: { name: 'Mossbury' } }],
    version: 6,
  }

  it('takes a child out of a family', () => {
    expect(unlinkChanges(ROWAN_FAMILY, FERN)).toEqual([
      {
        action: 'update',
        type: 'family',
        version: 6,
        record: {
          id: F_ROWAN,
          partners: [HAZEL, ROWAN],
          children: [{ personId: WILLOW, relationships: { [ROWAN]: 'step' } }],
          events: [{ type: 'marriage', place: { name: 'Mossbury' } }],
        },
      },
    ])
  })

  it("takes a partner out, with the children's relationships to them", () => {
    expect(unlinkChanges(ROWAN_FAMILY, ROWAN)).toEqual([
      {
        action: 'update',
        type: 'family',
        version: 6,
        record: {
          id: F_ROWAN,
          partners: [HAZEL],
          children: [
            { personId: WILLOW },
            { personId: FERN, relationships: { [HAZEL]: 'foster' } },
          ],
          events: [{ type: 'marriage', place: { name: 'Mossbury' } }],
        },
      },
    ])
  })

  it('removes a family that would link no one: fewer than two people left in it', () => {
    const pair: Family = {
      id: F_HAZEL_ALONE,
      partners: [HAZEL],
      children: [{ personId: FERN }],
      version: 3,
    }
    expect(unlinkChanges(pair, FERN)).toEqual([
      { action: 'delete', type: 'family', id: F_HAZEL_ALONE, version: 3 },
    ])
    expect(unlinkChanges(pair, HAZEL)).toEqual([
      { action: 'delete', type: 'family', id: F_HAZEL_ALONE, version: 3 },
    ])
  })

  it("gives nothing for someone who isn't in the family", () => {
    expect(unlinkChanges(ROWAN_FAMILY, LONE)).toBeUndefined()
  })
})

describe('familyRemovedBy', () => {
  it('says whether taking someone out removes the family', () => {
    const [, parents, rowan, alone] = GRAPH.families
    if (!parents || !rowan || !alone) throw new Error('missing family')
    expect(familyRemovedBy(parents, HAZEL)).toBe(false)
    expect(familyRemovedBy(rowan, ROWAN)).toBe(false)
    expect(familyRemovedBy(alone, FERN)).toBe(true)
  })
})

describe('setChildRelationship', () => {
  const PARENTS: Family = {
    id: F_PARENTS,
    partners: [OAK, ELM],
    children: [{ personId: HAZEL, relationships: { [ELM]: 'step' } }, { personId: BIRCH }],
    notes: ['Married at Mossbury.'],
    version: 4,
  }

  it("sets how a child relates to one parent, keeping the family's other details", () => {
    expect(setChildRelationship(PARENTS, HAZEL, OAK, 'adopted')).toEqual([
      {
        action: 'update',
        type: 'family',
        version: 4,
        record: {
          id: F_PARENTS,
          partners: [OAK, ELM],
          children: [
            { personId: HAZEL, relationships: { [ELM]: 'step', [OAK]: 'adopted' } },
            { personId: BIRCH },
          ],
          notes: ['Married at Mossbury.'],
        },
      },
    ])
  })

  it('records birth by leaving the relationship out, as the default', () => {
    expect(setChildRelationship(PARENTS, HAZEL, ELM, 'birth')).toEqual([
      {
        action: 'update',
        type: 'family',
        version: 4,
        record: {
          id: F_PARENTS,
          partners: [OAK, ELM],
          children: [{ personId: HAZEL }, { personId: BIRCH }],
          notes: ['Married at Mossbury.'],
        },
      },
    ])
  })

  it("gives nothing when the child or parent isn't in the family", () => {
    expect(setChildRelationship(PARENTS, FERN, OAK, 'adopted')).toBeUndefined()
    expect(setChildRelationship(PARENTS, HAZEL, ROWAN, 'adopted')).toBeUndefined()
  })
})
