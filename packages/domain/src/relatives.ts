import type { Change } from './changes.ts'
import type { GraphFamily } from './graph.ts'
import type { Family, Person } from './records.ts'

/**
 * Adding a parent, partner, child or brother or sister to someone already in the tree (#91):
 * where the new person can go, and the one list of changes that puts them there, applied
 * together or not at all (ADR 0009). Pure, so the browser and tests share it.
 */

export const RELATIVE_KINDS = ['parent', 'partner', 'child', 'sibling'] as const
export type RelativeKind = (typeof RELATIVE_KINDS)[number]

/** A place for the new person: an existing family to join, or a new one. */
export interface RelativeOption {
  /** The family to join; absent for a new family. */
  familyId?: string
  /** The family's partners before the new person joins, or a new family's partners. */
  partners: string[]
  /** Its children before the new person joins, or a new family's children. */
  children: string[]
  /** For a brother or sister: in the same family as the person, or with one parent only. */
  sibling?: 'full' | 'half'
}

/** Whether the new person joins as a partner (parent, partner) or a child (child, sibling). */
const joinsAsPartner = (kind: RelativeKind) => kind === 'parent' || kind === 'partner'

const optionOf = (family: GraphFamily): RelativeOption => ({
  familyId: family.id,
  partners: [...family.partners],
  children: family.children.map((child) => child.personId),
})

/**
 * Where a new relative of the person can go, the usual place first. Nothing for someone who
 * isn't in the tree.
 */
export function relativeOptions(
  graph: { people: readonly { id: string }[]; families: readonly GraphFamily[] },
  personId: string,
  kind: RelativeKind,
): RelativeOption[] {
  if (!graph.people.some((person) => person.id === personId)) return []
  const asChild = graph.families.filter((family) =>
    family.children.some((child) => child.personId === personId),
  )
  const asPartner = graph.families.filter((family) => family.partners.includes(personId))
  /** A family where someone is the only partner. */
  const aloneWith = (partnerId: string) =>
    graph.families.find(
      (family) => family.partners.length === 1 && family.partners[0] === partnerId,
    )

  switch (kind) {
    case 'parent':
      return [
        ...asChild.filter((family) => family.partners.length < 2).map(optionOf),
        { partners: [], children: [personId] },
      ]
    case 'partner':
      return [
        ...asPartner.filter((family) => family.partners.length === 1).map(optionOf),
        { partners: [personId], children: [] },
      ]
    case 'child':
      return [
        ...asPartner.map(optionOf),
        ...(aloneWith(personId) ? [] : [{ partners: [personId], children: [] }]),
      ]
    case 'sibling': {
      if (asChild.length === 0) return [{ partners: [], children: [personId], sibling: 'full' }]
      const options: RelativeOption[] = asChild.map((family) => ({
        ...optionOf(family),
        sibling: 'full',
      }))
      const offered = new Set(asChild.map((family) => family.id))
      for (const parentId of asChild.flatMap((family) => family.partners)) {
        for (const family of graph.families) {
          if (!family.partners.includes(parentId) || offered.has(family.id)) continue
          offered.add(family.id)
          options.push({ ...optionOf(family), sibling: 'half' })
        }
        if (!aloneWith(parentId))
          options.push({ partners: [parentId], children: [], sibling: 'half' })
      }
      return options
    }
  }
}

type PersonContent = Omit<Person, 'version'>

/**
 * The family change that puts someone in the place chosen: the family joined (its whole record,
 * at its version) or the family started. Undefined when the family, freshly loaded, no longer
 * fits: it isn't the one chosen, it's missing, it already has two partners, or they're in it.
 */
export function placeChange(
  kind: RelativeKind,
  option: RelativeOption,
  personId: string,
  { family, newFamilyId }: { family?: Family | undefined; newFamilyId: string },
): Change | undefined {
  const asPartner = joinsAsPartner(kind)

  if (option.familyId === undefined) {
    const partners = asPartner ? [...option.partners, personId] : option.partners
    const children = asPartner ? option.children : [...option.children, personId]
    return {
      action: 'create',
      type: 'family',
      record: {
        id: newFamilyId,
        partners,
        children: children.map((child) => ({ personId: child })),
      },
    }
  }

  if (family?.id !== option.familyId) return undefined
  const inFamily =
    family.partners.includes(personId) ||
    family.children.some((child) => child.personId === personId)
  if (inFamily || (asPartner && family.partners.length >= 2)) return undefined
  const { version, ...content } = family
  return {
    action: 'update',
    type: 'family',
    version,
    record: asPartner
      ? { ...content, partners: [...family.partners, personId] }
      : { ...content, children: [...family.children, { personId }] },
  }
}

/**
 * The changes that add the new person in the place chosen: the person, then the family joined
 * or started. Undefined when the family no longer fits, as `placeChange` says.
 */
export function addRelativeChanges(
  kind: RelativeKind,
  option: RelativeOption,
  person: PersonContent,
  place: { family?: Family; newFamilyId: string },
): Change[] | undefined {
  const family = placeChange(kind, option, person.id, place)
  return family && [{ action: 'create', type: 'person', record: person }, family]
}
