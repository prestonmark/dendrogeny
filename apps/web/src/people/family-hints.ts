import type { TreeGraph } from '@dendrogeny/domain'
import { familyLinks } from './family-links.ts'
import { listOf, NO_NAME } from './relative-words.ts'

/**
 * Lines that tell apart two people of the same name: "Child of Ivy and Rowan Larkspur",
 * "Partner of Willow Quince". Empty for someone in no family.
 */
export function familyHints(graph: TreeGraph, personId: string): string[] {
  const { parents, families } = familyLinks(graph, personId)
  const named = (ids: readonly string[]) =>
    listOf(
      [...new Set(ids)].map(
        (id) => graph.people.find((person) => person.id === id)?.name || NO_NAME,
      ),
    )
  const partners = families.flatMap(({ partner }) => (partner ? [partner.personId] : []))
  return [
    ...(parents.length > 0 ? [`Child of ${named(parents.map(({ personId: id }) => id))}`] : []),
    ...(partners.length > 0 ? [`Partner of ${named(partners)}`] : []),
  ]
}
