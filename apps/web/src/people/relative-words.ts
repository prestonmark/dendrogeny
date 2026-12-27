import type { RelativeKind, RelativeOption, TreeGraph } from '@dendrogeny/domain'

/** Words for relatives and the places they go, shared by adding (#91) and linking (#92). */

export const KIND_WORDS: Record<RelativeKind, string> = {
  parent: 'parent',
  partner: 'partner',
  child: 'child',
  sibling: 'brother or sister',
}

export const NO_NAME = 'someone with no name recorded'

/** Such as "Willow Quince, Fern Brightwater and someone with no name recorded". */
export function listOf(names: readonly string[]): string {
  if (names.length <= 1) return names.join('')
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`
}

/** A place for the new person, in words. */
export function optionLabel(
  graph: TreeGraph,
  personId: string,
  kind: RelativeKind,
  option: RelativeOption,
): string {
  const names = new Map(graph.people.map((person) => [person.id, person.name || NO_NAME]))
  const named = (ids: readonly string[]) => listOf(ids.map((id) => names.get(id) ?? NO_NAME))
  const { familyId, partners, children } = option
  switch (kind) {
    case 'parent':
      if (familyId === undefined) {
        return 'In a family of their own, such as for an adoptive or step parent'
      }
      return partners.length > 0
        ? `Alongside ${named(partners)}`
        : `As a parent of ${named(children)}`
    case 'partner':
      if (familyId === undefined) return 'With no children yet'
      return children.length > 0
        ? `As the other parent of ${named(children)}`
        : 'In their family with no one else recorded'
    case 'child': {
      const others = partners.filter((partner) => partner !== personId)
      return others.length > 0 ? `With ${named(others)}` : 'With no other parent recorded'
    }
    case 'sibling': {
      if (partners.length === 0) return 'In the same family, with no parents recorded'
      const parents =
        partners.length === 1 && option.sibling === 'half'
          ? `${named(partners)}, other parent not recorded`
          : named(partners)
      return `A child of ${parents}${option.sibling === 'half' ? ' (half brother or sister)' : ''}`
    }
  }
}
