import type { ChildRelationship } from '@dendrogeny/domain'
import { FOCUS_KEY, type PersonBox, type TreeLayout } from './layout.ts'

/**
 * The people a layout shows, as nested lists for screen readers (ADR 0010): the focus person
 * with their parents above them, and their partners with each family's children below. Built
 * from the layout's boxes and lines, so it lists exactly who the drawing shows. Placeholders
 * for parents who aren't recorded are left out.
 */

export interface OutlinePerson {
  key: string
  personId: string
  /** Parents shown above an ancestor or the focus person. */
  parents: OutlinePerson[]
  /** Families shown below the focus person or a descendant. */
  families: OutlineFamily[]
}

export interface OutlineFamily {
  key: string
  /** Absent for children with only this person recorded as a parent. */
  partner?: { key: string; personId: string }
  children: OutlineChild[]
}

export interface OutlineChild {
  person: OutlinePerson
  /** Links other than by birth, such as adopted by the partner. */
  links: { relationship: Exclude<ChildRelationship, 'birth' | 'unknown'>; parentId: string }[]
}

export function outlineOf(layout: TreeLayout): OutlinePerson | undefined {
  const people = new Map<string, PersonBox>()
  for (const box of layout.boxes) if (box.kind === 'person') people.set(box.key, box)
  const families = layout.connectors.filter((each) => each.kind === 'children')
  const byX = (a: PersonBox, b: PersonBox) => a.x - b.x

  function up(box: PersonBox): OutlinePerson {
    const parents = families
      .filter((family) => family.children.some((child) => child.key === box.key))
      .flatMap((family) => family.parents.flatMap((key) => people.get(key) ?? []))
      .sort(byX)
    return { key: box.key, personId: box.personId, parents: parents.map(up), families: [] }
  }

  function down(box: PersonBox): OutlinePerson {
    const shown = new Map<string, OutlineFamily>()
    const family = (familyId: string) => {
      let found = shown.get(familyId)
      if (!found) {
        found = { key: `${box.key}/${familyId}`, children: [] }
        shown.set(familyId, found)
      }
      return found
    }
    for (const connector of layout.connectors) {
      if (connector.kind === 'partners' && connector.from === box.key) {
        const partner = people.get(connector.to)
        if (partner && connector.familyId !== undefined) {
          family(connector.familyId).partner = { key: partner.key, personId: partner.personId }
        }
      }
      if (
        connector.kind === 'children' &&
        connector.parents.includes(box.key) &&
        connector.familyId !== undefined
      ) {
        for (const child of connector.children) {
          const person = people.get(child.key)
          if (!person) continue
          const links = connector.parents.flatMap((key, position) => {
            const parent = people.get(key)
            const relationship = child.relationships[position]
            return parent &&
              relationship !== undefined &&
              relationship !== 'birth' &&
              relationship !== 'unknown'
              ? [{ relationship, parentId: parent.personId }]
              : []
          })
          family(connector.familyId).children.push({ person: down(person), links })
        }
      }
    }
    return { key: box.key, personId: box.personId, parents: [], families: [...shown.values()] }
  }

  const focus = people.get(FOCUS_KEY)
  if (!focus) return undefined
  return { ...down(focus), parents: up(focus).parents }
}
