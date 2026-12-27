import {
  type ChildRelationship,
  type GraphPerson,
  type Sibling,
  type TreeGraph,
} from '@dendrogeny/domain'
import { familyGraphOf } from '../trees/family-graph.ts'

/** A person's parents, partners, children and siblings, named for the person page (#86). */

export interface Relative {
  personId: string
  /** What they are to the person, such as "Mother" or "Half-brother". */
  label: string
}

export interface PartnerFamily {
  familyId: string
  /** Missing when the family has no other partner. */
  partner?: Relative
  children: Relative[]
}

export interface FamilyLinks {
  parents: Relative[]
  families: PartnerFamily[]
  siblings: Relative[]
}

type Sex = GraphPerson['sex']

/** Female, male and neutral forms of a word. */
type Forms = readonly [female: string, male: string, neutral: string]

const PARTNER: Forms = ['Wife', 'Husband', 'Partner']

const PARENT: Record<ChildRelationship, Forms> = {
  birth: ['Mother', 'Father', 'Parent'],
  unknown: ['Mother', 'Father', 'Parent'],
  adopted: ['Adoptive mother', 'Adoptive father', 'Adoptive parent'],
  step: ['Stepmother', 'Stepfather', 'Step-parent'],
  foster: ['Foster mother', 'Foster father', 'Foster parent'],
  other: ['Mother (other)', 'Father (other)', 'Parent (other)'],
}

const CHILD: Record<ChildRelationship, Forms> = {
  birth: ['Daughter', 'Son', 'Child'],
  unknown: ['Daughter', 'Son', 'Child'],
  adopted: ['Adopted daughter', 'Adopted son', 'Adopted child'],
  step: ['Stepdaughter', 'Stepson', 'Stepchild'],
  foster: ['Foster daughter', 'Foster son', 'Foster child'],
  other: ['Daughter (other)', 'Son (other)', 'Child (other)'],
}

const SIBLING: Record<Sibling['kind'], Forms> = {
  full: ['Sister', 'Brother', 'Sibling'],
  half: ['Half-sister', 'Half-brother', 'Half-sibling'],
  step: ['Stepsister', 'Stepbrother', 'Stepsibling'],
}

function word([female, male, neutral]: Forms, sex: Sex | undefined): string {
  if (sex === 'female') return female
  if (sex === 'male') return male
  return neutral
}

/** Everyone in the person's close family, in the order the tree records them. */
export function familyLinks(graph: TreeGraph, personId: string): FamilyLinks {
  const family = familyGraphOf(graph)
  const relative = (id: string, forms: Forms): Relative => ({
    personId: id,
    label: word(forms, family.person(id)?.sex),
  })

  const parents = family
    .parents(personId)
    .map((link) => relative(link.personId, PARENT[link.relationship]))

  const children = family.children(personId)
  const families = family.partners(personId).map(({ familyId, partnerId }) => ({
    familyId,
    ...(partnerId !== undefined && { partner: relative(partnerId, PARTNER) }),
    children: children
      .filter((child) => child.familyId === familyId)
      .map((child) => relative(child.personId, CHILD[child.relationship])),
  }))

  const siblings = family
    .siblings(personId)
    .map((sibling) => relative(sibling.personId, SIBLING[sibling.kind]))

  return { parents, families, siblings }
}
