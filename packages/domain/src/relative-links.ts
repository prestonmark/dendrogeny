import type { Change } from './changes.ts'
import type { GraphFamily } from './graph.ts'
import type { ChildRelationship, Family } from './records.ts'
import {
  placeChange,
  relativeOptions,
  type RelativeKind,
  type RelativeOption,
} from './relatives.ts'

/**
 * Linking people already in the tree, unlinking them, and saying how each child relates to
 * each parent (#92). Each builds the changes for one request (ADR 0009). Pure, so the browser
 * and tests share it.
 */

interface GraphLike {
  people: readonly { id: string }[]
  families: readonly GraphFamily[]
}

const hasChild = (family: GraphFamily, personId: string) =>
  family.children.some((child) => child.personId === personId)

const isIn = (family: GraphFamily, personId: string) =>
  family.partners.includes(personId) || hasChild(family, personId)

/**
 * Whether `otherId` is already that relative of the person: a parent, partner or child by any
 * family, or a brother or sister sharing a family as children.
 */
export function alreadyRelated(
  graph: GraphLike,
  personId: string,
  kind: RelativeKind,
  otherId: string,
): boolean {
  return graph.families.some((family) => {
    switch (kind) {
      case 'parent':
        return family.partners.includes(otherId) && hasChild(family, personId)
      case 'child':
        return family.partners.includes(personId) && hasChild(family, otherId)
      case 'partner':
        return family.partners.includes(personId) && family.partners.includes(otherId)
      case 'sibling':
        return hasChild(family, personId) && hasChild(family, otherId)
    }
  })
}

/**
 * Where `otherId`, already in the tree, can be linked as that relative of the person: the
 * places a new relative could go, without the families they're already in. Nothing when they
 * are the person, or already that relative.
 */
export function linkOptions(
  graph: GraphLike,
  personId: string,
  kind: RelativeKind,
  otherId: string,
): RelativeOption[] {
  if (otherId === personId || alreadyRelated(graph, personId, kind, otherId)) return []
  const byId = new Map(graph.families.map((family) => [family.id, family]))
  return relativeOptions(graph, personId, kind).filter((option) => {
    const family = option.familyId === undefined ? undefined : byId.get(option.familyId)
    return !family || !isIn(family, otherId)
  })
}

const joinsAsPartner = (kind: RelativeKind) => kind === 'parent' || kind === 'partner'

/** Whether `descendant` is `ancestor`'s child, grandchild and so on, through the families given. */
export function isDescendant(
  families: readonly GraphFamily[],
  ancestor: string,
  descendant: string,
): boolean {
  const seen = new Set<string>([ancestor])
  const queue = [ancestor]
  for (let person = queue.shift(); person !== undefined; person = queue.shift()) {
    for (const family of families) {
      if (!family.partners.includes(person)) continue
      for (const { personId } of family.children) {
        if (personId === descendant) return true
        if (!seen.has(personId)) {
          seen.add(personId)
          queue.push(personId)
        }
      }
    }
  }
  return false
}

/**
 * Why linking `otherId` in the place chosen can't be done, or undefined when it can. The only
 * reason is a loop: the link would make someone their own ancestor.
 */
export function linkProblem(
  graph: GraphLike,
  kind: RelativeKind,
  option: RelativeOption,
  otherId: string,
): 'own-ancestor' | undefined {
  const asPartner = joinsAsPartner(kind)
  const linked: GraphFamily = {
    id: option.familyId ?? '',
    partners: asPartner ? [...option.partners, otherId] : option.partners,
    children: (asPartner ? option.children : [...option.children, otherId]).map((personId) => ({
      personId,
    })),
  }
  const families = [...graph.families.filter((family) => family.id !== option.familyId), linked]
  // Only this family changes, so a new loop runs from one of its children down to one of its
  // partners.
  for (const partner of linked.partners) {
    for (const { personId: child } of linked.children) {
      if (child === partner || isDescendant(families, child, partner)) return 'own-ancestor'
    }
  }
  return undefined
}

/**
 * The change that links `otherId` in the place chosen: the family joined or started, creating
 * no one. Undefined when the family, freshly loaded, no longer fits.
 */
export function linkRelativeChanges(
  kind: RelativeKind,
  option: RelativeOption,
  otherId: string,
  place: { family?: Family; newFamilyId: string },
): Change[] | undefined {
  const change = placeChange(kind, option, otherId, place)
  return change && [change]
}

/** How many people would be left in the family without the person. */
function leftWithout(family: GraphFamily, personId: string): number {
  return (
    family.partners.filter((partner) => partner !== personId).length +
    family.children.filter((child) => child.personId !== personId).length
  )
}

/** Whether taking the person out leaves the family linking no one, so it's removed. */
export function familyRemovedBy(family: GraphFamily, personId: string): boolean {
  return leftWithout(family, personId) < 2
}

/**
 * The change that takes someone out of a family, as a partner or a child. A partner's place in
 * the children's relationships goes too. A family left with fewer than two people links no
 * one, so it's removed. Undefined when they aren't in it.
 */
export function unlinkChanges(family: Family, personId: string): Change[] | undefined {
  if (!isIn(family, personId)) return undefined
  if (familyRemovedBy(family, personId)) {
    return [{ action: 'delete', type: 'family', id: family.id, version: family.version }]
  }
  const { version, ...content } = family
  return [
    {
      action: 'update',
      type: 'family',
      version,
      record: {
        ...content,
        partners: family.partners.filter((partner) => partner !== personId),
        children: family.children
          .filter((child) => child.personId !== personId)
          .map((child) => withRelationships(child, child.relationships, personId)),
      },
    },
  ]
}

type FamilyChild = Family['children'][number]

/** The child with these relationships, less any to `without`, and none at all when empty. */
function withRelationships(
  child: FamilyChild,
  relationships: FamilyChild['relationships'],
  without?: string,
): FamilyChild {
  const kept = Object.entries(relationships ?? {}).filter(([parentId]) => parentId !== without)
  return kept.length > 0
    ? { personId: child.personId, relationships: Object.fromEntries(kept) }
    : { personId: child.personId }
}

/**
 * The change that sets how a child relates to one parent in a family. Birth, the default, is
 * left out. Undefined when the child or the parent isn't in the family.
 */
export function setChildRelationship(
  family: Family,
  childId: string,
  parentId: string,
  relationship: ChildRelationship,
): Change[] | undefined {
  if (!hasChild(family, childId) || !family.partners.includes(parentId)) return undefined
  const { version, ...content } = family
  return [
    {
      action: 'update',
      type: 'family',
      version,
      record: {
        ...content,
        children: family.children.map((child) => {
          if (child.personId !== childId) return child
          const others = Object.entries(child.relationships ?? {}).filter(([id]) => id !== parentId)
          const relationships = Object.fromEntries(
            relationship === 'birth' ? others : [...others, [parentId, relationship]],
          )
          return withRelationships(child, relationships)
        }),
      },
    },
  ]
}
