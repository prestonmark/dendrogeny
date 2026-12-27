import type { TreeGraph } from './tree-graph.ts'

/** A family the person is a partner in: who stays, and whether it is left empty and deleted. */
export interface PartnerFamilyEffect {
  familyId: string
  /** The other partners. */
  partners: string[]
  children: string[]
  deleted: boolean
}

/** A family the person is a child of: their parents and the other children. */
export interface ChildFamilyEffect {
  familyId: string
  parents: string[]
  siblings: string[]
  deleted: boolean
}

export interface PersonDeletionEffects {
  asPartner: PartnerFamilyEffect[]
  asChild: ChildFamilyEffect[]
}

/**
 * What else changes when a person is deleted, as the API does it (ADR 0009): they leave every
 * family they are in, and a family left with no partners and no children is deleted.
 */
export function personDeletionEffects(graph: TreeGraph, personId: string): PersonDeletionEffects {
  const effects: PersonDeletionEffects = { asPartner: [], asChild: [] }
  for (const family of graph.families) {
    const partners = family.partners.filter((partner) => partner !== personId)
    const children = family.children
      .map((child) => child.personId)
      .filter((child) => child !== personId)
    const deleted = partners.length === 0 && children.length === 0
    if (family.partners.includes(personId)) {
      effects.asPartner.push({ familyId: family.id, partners, children, deleted })
    }
    if (family.children.some((child) => child.personId === personId)) {
      effects.asChild.push({
        familyId: family.id,
        parents: partners,
        siblings: children,
        deleted,
      })
    }
  }
  return effects
}
