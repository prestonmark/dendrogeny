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
  const childLinks = layout.connectors.filter((each) => each.kind === 'child')
  const byX = (a: PersonBox, b: PersonBox) => a.x - b.x

  function up(box: PersonBox): OutlinePerson {
    const parents = childLinks
      .filter((link) => link.child === box.key)
      .flatMap((link) => people.get(link.parent) ?? [])
      .sort(byX)
    return { key: box.key, personId: box.personId, parents: parents.map(up), families: [] }
  }

  function down(box: PersonBox): OutlinePerson {
    const families = new Map<string, OutlineFamily>()
    const family = (familyId: string) => {
      let found = families.get(familyId)
      if (!found) {
        found = { key: `${box.key}/${familyId}`, children: [] }
        families.set(familyId, found)
      }
      return found
    }
    for (const connector of layout.connectors) {
      if (connector.kind === 'partners' && connector.from === box.key) {
        const partner = people.get(connector.to)
        if (partner) {
          family(connector.familyId).partner = { key: partner.key, personId: partner.personId }
        }
      }
      if (
        connector.kind === 'child' &&
        connector.parent === box.key &&
        connector.familyId !== undefined
      ) {
        const child = people.get(connector.child)
        if (!child) continue
        const links = childLinks
          .filter((link) => link.child === child.key && link.familyId === connector.familyId)
          .flatMap((link) => {
            const parent = people.get(link.parent)
            return parent && link.relationship !== 'birth' && link.relationship !== 'unknown'
              ? [{ relationship: link.relationship, parentId: parent.personId }]
              : []
          })
        family(connector.familyId).children.push({ person: down(child), links })
      }
    }
    return { key: box.key, personId: box.personId, parents: [], families: [...families.values()] }
  }

  const focus = people.get(FOCUS_KEY)
  if (!focus) return undefined
  return { ...down(focus), parents: up(focus).parents }
}
