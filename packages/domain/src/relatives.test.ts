import { describe, expect, it } from 'vitest'
import type { Family, Person } from './records.ts'
import { addRelativeChanges, relativeOptions } from './relatives.ts'
import type { TreeGraph } from './tree-graph.ts'

// Adding a parent, partner, child or brother or sister to someone already in the tree (#91):
// where the new person can go, and the one list of changes that puts them there. Made-up
// people.

const id = (n: number) => `91919191-9191-4919-8919-${String(n).padStart(12, '0')}`
const HAZEL = id(1)
const OAK = id(2)
const ELM = id(3)
const BIRCH = id(4)
const ASH = id(5)
const HOLLY = id(6)
const IVY = id(7)
const ROWAN = id(8)
const WILLOW = id(9)
const FERN = id(10)
const LONE = id(11)
const PIP = id(12)
const NEW = id(50)
const F_PARENTS = id(101)
const F_OAK_ASH = id(102)
const F_ELM_ALONE = id(103)
const F_ROWAN = id(104)
const F_HAZEL_ALONE = id(105)
const F_NO_PARENTS = id(106)
const NEW_FAMILY = id(150)

const person = (personId: string) => ({ id: personId, sex: 'unknown' as const, name: '' })

/**
 * Hazel's parents are Oak and Elm, with her brother Birch. Oak also has Holly with Ash, and Elm
 * has Ivy with no other parent recorded. Hazel has Willow with Rowan, and Fern with no other
 * parent recorded. Pip is in a family with no parents recorded. Lone is in no family.
 */
const GRAPH: TreeGraph = {
  treeVersion: 7,
  people: [HAZEL, OAK, ELM, BIRCH, ASH, HOLLY, IVY, ROWAN, WILLOW, FERN, LONE, PIP].map(person),
  families: [
    { id: F_PARENTS, partners: [OAK, ELM], children: [{ personId: HAZEL }, { personId: BIRCH }] },
    { id: F_OAK_ASH, partners: [OAK, ASH], children: [{ personId: HOLLY }] },
    { id: F_ELM_ALONE, partners: [ELM], children: [{ personId: IVY }] },
    { id: F_ROWAN, partners: [HAZEL, ROWAN], children: [{ personId: WILLOW }] },
    { id: F_HAZEL_ALONE, partners: [HAZEL], children: [{ personId: FERN }] },
    { id: F_NO_PARENTS, partners: [], children: [{ personId: PIP }] },
  ],
}

describe('relativeOptions', () => {
  describe('a parent', () => {
    it('joins a parents family with a place free, or starts a family of their own', () => {
      expect(relativeOptions(GRAPH, FERN, 'parent')).toEqual([
        { familyId: F_HAZEL_ALONE, partners: [HAZEL], children: [FERN] },
        { partners: [], children: [FERN] },
      ])
      expect(relativeOptions(GRAPH, PIP, 'parent')).toEqual([
        { familyId: F_NO_PARENTS, partners: [], children: [PIP] },
        { partners: [], children: [PIP] },
      ])
    })

    it('starts a family when both parents are recorded, or there are none', () => {
      expect(relativeOptions(GRAPH, HAZEL, 'parent')).toEqual([{ partners: [], children: [HAZEL] }])
      expect(relativeOptions(GRAPH, LONE, 'parent')).toEqual([{ partners: [], children: [LONE] }])
    })
  })

  describe('a partner', () => {
    it('becomes the other parent in a family with no other parent, or starts one', () => {
      expect(relativeOptions(GRAPH, HAZEL, 'partner')).toEqual([
        { familyId: F_HAZEL_ALONE, partners: [HAZEL], children: [FERN] },
        { partners: [HAZEL], children: [] },
      ])
    })

    it('starts a family when every family already has two partners', () => {
      expect(relativeOptions(GRAPH, ROWAN, 'partner')).toEqual([
        { partners: [ROWAN], children: [] },
      ])
    })
  })

  describe('a child', () => {
    it('goes into the family with any partner, or with no other parent', () => {
      expect(relativeOptions(GRAPH, HAZEL, 'child')).toEqual([
        { familyId: F_ROWAN, partners: [HAZEL, ROWAN], children: [WILLOW] },
        { familyId: F_HAZEL_ALONE, partners: [HAZEL], children: [FERN] },
      ])
    })

    it('starts a family with no other parent when there is none yet', () => {
      expect(relativeOptions(GRAPH, ROWAN, 'child')).toEqual([
        { familyId: F_ROWAN, partners: [HAZEL, ROWAN], children: [WILLOW] },
        { partners: [ROWAN], children: [] },
      ])
      expect(relativeOptions(GRAPH, LONE, 'child')).toEqual([{ partners: [LONE], children: [] }])
    })
  })

  describe('a brother or sister', () => {
    it("goes into the parents' family as a full sibling, or another family of one parent as a half sibling", () => {
      expect(relativeOptions(GRAPH, HAZEL, 'sibling')).toEqual([
        { familyId: F_PARENTS, partners: [OAK, ELM], children: [HAZEL, BIRCH], sibling: 'full' },
        // Oak's other family, then a new one with Oak alone, as Oak has none.
        { familyId: F_OAK_ASH, partners: [OAK, ASH], children: [HOLLY], sibling: 'half' },
        { partners: [OAK], children: [], sibling: 'half' },
        // Elm already has a family with no other parent.
        { familyId: F_ELM_ALONE, partners: [ELM], children: [IVY], sibling: 'half' },
      ])
    })

    it('shares a family with one parent, or none, in full', () => {
      expect(relativeOptions(GRAPH, FERN, 'sibling')).toEqual([
        { familyId: F_HAZEL_ALONE, partners: [HAZEL], children: [FERN], sibling: 'full' },
        { familyId: F_ROWAN, partners: [HAZEL, ROWAN], children: [WILLOW], sibling: 'half' },
      ])
      expect(relativeOptions(GRAPH, PIP, 'sibling')).toEqual([
        { familyId: F_NO_PARENTS, partners: [], children: [PIP], sibling: 'full' },
      ])
    })

    it('starts a family with no parents recorded for someone with no parents family', () => {
      expect(relativeOptions(GRAPH, LONE, 'sibling')).toEqual([
        { partners: [], children: [LONE], sibling: 'full' },
      ])
    })
  })

  it('offers nothing for someone not in the tree', () => {
    for (const kind of ['parent', 'partner', 'child', 'sibling'] as const) {
      expect(relativeOptions(GRAPH, id(99), kind)).toEqual([])
    }
  })
})

describe('addRelativeChanges', () => {
  const NEWCOMER: Omit<Person, 'version'> = { id: NEW, sex: 'female', names: [{ given: 'Wren' }] }

  /** A family as the API returns it, with everything the graph leaves out. */
  const HAZEL_ALONE_CONTENT: Omit<Family, 'version'> = {
    id: F_HAZEL_ALONE,
    gedcomId: 'F9',
    partners: [HAZEL],
    children: [{ personId: FERN }],
    events: [{ type: 'marriage', place: { name: 'Mossbury' } }],
    notes: ['Lived over the mill.'],
    raw: [{ tag: '_UID', value: 'F9-UID', children: [] }],
  }
  const HAZEL_ALONE: Family = { ...HAZEL_ALONE_CONTENT, version: 3 }

  const ROWAN_FAMILY: Family = {
    id: F_ROWAN,
    partners: [HAZEL, ROWAN],
    children: [{ personId: WILLOW, relationships: { [ROWAN]: 'adopted' } }],
    version: 5,
  }

  it('adds a parent to a family as its second partner, keeping the rest of it, in one list', () => {
    expect(
      addRelativeChanges(
        'parent',
        { familyId: F_HAZEL_ALONE, partners: [HAZEL], children: [FERN] },
        NEWCOMER,
        { family: HAZEL_ALONE, newFamilyId: NEW_FAMILY },
      ),
    ).toEqual([
      { action: 'create', type: 'person', record: NEWCOMER },
      {
        action: 'update',
        type: 'family',
        version: 3,
        record: { ...HAZEL_ALONE_CONTENT, partners: [HAZEL, NEW] },
      },
    ])
  })

  it('starts a family for a parent, with the child in it', () => {
    expect(
      addRelativeChanges('parent', { partners: [], children: [HAZEL] }, NEWCOMER, {
        newFamilyId: NEW_FAMILY,
      }),
    ).toEqual([
      { action: 'create', type: 'person', record: NEWCOMER },
      {
        action: 'create',
        type: 'family',
        record: { id: NEW_FAMILY, partners: [NEW], children: [{ personId: HAZEL }] },
      },
    ])
  })

  it('adds a partner to a family with no other parent, or starts one with no children', () => {
    expect(
      addRelativeChanges(
        'partner',
        { familyId: F_HAZEL_ALONE, partners: [HAZEL], children: [FERN] },
        NEWCOMER,
        { family: HAZEL_ALONE, newFamilyId: NEW_FAMILY },
      )?.[1],
    ).toEqual({
      action: 'update',
      type: 'family',
      version: 3,
      record: { ...HAZEL_ALONE_CONTENT, partners: [HAZEL, NEW] },
    })
    expect(
      addRelativeChanges('partner', { partners: [ROWAN], children: [] }, NEWCOMER, {
        newFamilyId: NEW_FAMILY,
      })?.[1],
    ).toEqual({
      action: 'create',
      type: 'family',
      record: { id: NEW_FAMILY, partners: [ROWAN, NEW], children: [] },
    })
  })

  it("adds a child last in a family, keeping the other children's relationships", () => {
    expect(
      addRelativeChanges(
        'child',
        { familyId: F_ROWAN, partners: [HAZEL, ROWAN], children: [WILLOW] },
        NEWCOMER,
        { family: ROWAN_FAMILY, newFamilyId: NEW_FAMILY },
      )?.[1],
    ).toEqual({
      action: 'update',
      type: 'family',
      version: 5,
      record: {
        id: F_ROWAN,
        partners: [HAZEL, ROWAN],
        children: [{ personId: WILLOW, relationships: { [ROWAN]: 'adopted' } }, { personId: NEW }],
      },
    })
  })

  it('starts a family for a child with one parent, or a sibling with none', () => {
    expect(
      addRelativeChanges('child', { partners: [ROWAN], children: [] }, NEWCOMER, {
        newFamilyId: NEW_FAMILY,
      })?.[1],
    ).toEqual({
      action: 'create',
      type: 'family',
      record: { id: NEW_FAMILY, partners: [ROWAN], children: [{ personId: NEW }] },
    })
    expect(
      addRelativeChanges('sibling', { partners: [], children: [LONE], sibling: 'full' }, NEWCOMER, {
        newFamilyId: NEW_FAMILY,
      })?.[1],
    ).toEqual({
      action: 'create',
      type: 'family',
      record: {
        id: NEW_FAMILY,
        partners: [],
        children: [{ personId: LONE }, { personId: NEW }],
      },
    })
  })

  it('adds a half sibling to a new family with the shared parent', () => {
    expect(
      addRelativeChanges('sibling', { partners: [OAK], children: [], sibling: 'half' }, NEWCOMER, {
        newFamilyId: NEW_FAMILY,
      })?.[1],
    ).toEqual({
      action: 'create',
      type: 'family',
      record: { id: NEW_FAMILY, partners: [OAK], children: [{ personId: NEW }] },
    })
  })

  it("gives nothing when the family no longer fits: it's full now, or it isn't the one chosen", () => {
    const join = { familyId: F_HAZEL_ALONE, partners: [HAZEL], children: [FERN] }
    const filled: Family = { ...HAZEL_ALONE, partners: [HAZEL, ROWAN], version: 4 }
    expect(
      addRelativeChanges('partner', join, NEWCOMER, { family: filled, newFamilyId: NEW_FAMILY }),
    ).toBeUndefined()
    expect(
      addRelativeChanges('child', join, NEWCOMER, {
        family: ROWAN_FAMILY,
        newFamilyId: NEW_FAMILY,
      }),
    ).toBeUndefined()
    expect(addRelativeChanges('child', join, NEWCOMER, { newFamilyId: NEW_FAMILY })).toBeUndefined()
  })
})
