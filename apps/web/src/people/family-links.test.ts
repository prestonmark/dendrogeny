import type { TreeGraph } from '@dendrogeny/domain'
import { describe, expect, it } from 'vitest'
import { familyLinks } from './family-links.ts'

// A person's parents, partners, children and siblings, named for the person page (#86).

const id = (n: number) => `55555555-5555-4555-8555-${String(n).padStart(12, '0')}`
const HAZEL = id(1)
const OAK = id(2)
const ELM = id(3)
const BIRCH = id(4)
const ROWAN = id(5)
const WILLOW = id(6)
const LARCH = id(7)
const ASPEN = id(8)
const SORREL = id(9)
const TANSY = id(10)
const FERN = id(11)
const CLOVER = id(12)
const F_PARENTS = id(101)
const F_ROWAN = id(102)
const F_LARCH = id(103)
const F_OAK_AGAIN = id(104)
const F_ALONE = id(105)
const F_TANSY = id(106)

const GRAPH: TreeGraph = {
  treeVersion: 1,
  people: [
    { id: HAZEL, sex: 'female', name: 'Hazel Brightwater' },
    { id: OAK, sex: 'male', name: 'Oak Brightwater' },
    { id: ELM, sex: 'female', name: 'Elm Brightwater' },
    { id: BIRCH, sex: 'male', name: 'Birch Brightwater' },
    { id: ROWAN, sex: 'male', name: 'Rowan Quince' },
    { id: WILLOW, sex: 'female', name: 'Willow Quince' },
    { id: LARCH, sex: 'unknown', name: 'Larch Hale' },
    { id: ASPEN, sex: 'male', name: 'Aspen Hale' },
    { id: SORREL, sex: 'female', name: 'Sorrel Brightwater' },
    { id: TANSY, sex: 'female', name: 'Tansy Moor' },
    { id: FERN, sex: 'unknown', name: 'Fern Brightwater' },
    { id: CLOVER, sex: 'female', name: 'Clover Moor' },
  ],
  families: [
    {
      id: F_PARENTS,
      partners: [OAK, ELM],
      children: [{ personId: HAZEL, relationships: { [OAK]: 'adopted' } }, { personId: BIRCH }],
    },
    { id: F_ROWAN, partners: [HAZEL, ROWAN], children: [{ personId: WILLOW }] },
    {
      id: F_LARCH,
      partners: [HAZEL, LARCH],
      children: [
        { personId: ASPEN, relationships: { [HAZEL]: 'adopted' } },
        { personId: FERN, relationships: { [HAZEL]: 'foster', [LARCH]: 'birth' } },
      ],
    },
    // Oak's later family: Sorrel is Hazel's half-sister, and Tansy's own child Clover her
    // stepsister.
    { id: F_OAK_AGAIN, partners: [OAK, TANSY], children: [{ personId: SORREL }] },
    { id: F_TANSY, partners: [TANSY], children: [{ personId: CLOVER }] },
    { id: F_ALONE, partners: [HAZEL], children: [] },
  ],
}

describe('familyLinks', () => {
  it('names parents by sex and how the person is their child', () => {
    expect(familyLinks(GRAPH, HAZEL).parents).toEqual([
      { personId: OAK, label: 'Adoptive father' },
      { personId: ELM, label: 'Mother' },
    ])
  })

  it('names step, foster and other parents', () => {
    const graph: TreeGraph = {
      ...GRAPH,
      families: [
        {
          id: F_PARENTS,
          partners: [OAK, ELM],
          children: [{ personId: HAZEL, relationships: { [OAK]: 'step', [ELM]: 'foster' } }],
        },
        {
          id: F_OAK_AGAIN,
          partners: [TANSY, LARCH],
          children: [{ personId: HAZEL, relationships: { [TANSY]: 'other', [LARCH]: 'unknown' } }],
        },
      ],
    }
    expect(familyLinks(graph, HAZEL).parents).toEqual([
      { personId: OAK, label: 'Stepfather' },
      { personId: ELM, label: 'Foster mother' },
      { personId: TANSY, label: 'Mother (other)' },
      { personId: LARCH, label: 'Parent' },
    ])
  })

  it('lists each family with its partner and children, in order', () => {
    expect(familyLinks(GRAPH, HAZEL).families).toEqual([
      {
        familyId: F_ROWAN,
        partner: { personId: ROWAN, label: 'Husband' },
        children: [{ personId: WILLOW, label: 'Daughter' }],
      },
      {
        familyId: F_LARCH,
        partner: { personId: LARCH, label: 'Partner' },
        children: [
          { personId: ASPEN, label: 'Adopted son' },
          { personId: FERN, label: 'Foster child' },
        ],
      },
      { familyId: F_ALONE, children: [] },
    ])
  })

  it('names siblings as full, half or step', () => {
    expect(familyLinks(GRAPH, HAZEL).siblings).toEqual([
      { personId: BIRCH, label: 'Brother' },
      { personId: SORREL, label: 'Half-sister' },
      { personId: CLOVER, label: 'Stepsister' },
    ])
    // Fern is fostered by Hazel, so shares only Larch with Aspen.
    expect(familyLinks(GRAPH, ASPEN).siblings).toEqual([
      { personId: WILLOW, label: 'Half-sister' },
      { personId: FERN, label: 'Half-sibling' },
    ])
  })

  it('is empty for someone with no family recorded', () => {
    expect(familyLinks({ ...GRAPH, families: [] }, HAZEL)).toEqual({
      parents: [],
      families: [],
      siblings: [],
    })
  })
})
