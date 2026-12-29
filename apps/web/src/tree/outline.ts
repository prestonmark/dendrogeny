import type { ChildRelationship } from '@dendrogeny/domain'
import { FOCUS_KEY, type PersonBox, type TreeLayout } from './layout.ts'

/**
 * The people a layout shows, as nested lists for screen readers (ADR 0010): the focus person
 * with their parents above them, and their partners with each family's children below. In
 * Whole family (#158) the focus person and each ancestor also have their brothers and sisters,
 * each with their own families, and an ancestor their other partners and children. Built from
 * the layout's boxes and lines, so it lists exactly who the drawing shows. Placeholders for
 * parents who aren't recorded are left out.
 */

export interface OutlinePerson {
  key: string
  personId: string
  /** Parents shown above an ancestor or the focus person. */
  parents: OutlinePerson[]
  /** Brothers and sisters shown beside an ancestor or the focus person, in Whole family. */
  siblings: OutlinePerson[]
  /** Families shown below the focus person, a relative or a descendant. */
  families: OutlineFamily[]
  /** An ancestor's families other than the one leading to the focus person, in Whole family. */
  otherFamilies: OutlineFamily[]
}

export interface OutlineFamily {
  key: string
  familyId: string
  /** Absent for children with only this person recorded as a parent. */
  partner?: { key: string; personId: string }
  children: OutlineChild[]
  /** Children left out of the drawing, which marks them (#158). */
  hidden?: number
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

  /** The focus person or an ancestor, reached from their child's family `via`. */
  function up(box: PersonBox, via?: string): OutlinePerson {
    const above = families.filter((family) =>
      family.children.some((child) => child.key === box.key),
    )
    const parents = above
      .flatMap((family) =>
        family.parents.flatMap((key) => {
          const parent = people.get(key)
          return parent ? [{ parent, familyId: family.familyId }] : []
        }),
      )
      .sort((a, b) => byX(a.parent, b.parent))
    const siblings = above.flatMap((family) =>
      family.children.flatMap((child) => {
        const sibling = child.key === box.key ? undefined : people.get(child.key)
        return sibling ? [down(sibling)] : []
      }),
    )
    return {
      key: box.key,
      personId: box.personId,
      parents: parents.map(({ parent, familyId }) => up(parent, familyId)),
      siblings,
      families: [],
      otherFamilies:
        via === undefined ? [] : down(box).families.filter((family) => family.familyId !== via),
    }
  }

  function down(box: PersonBox): OutlinePerson {
    const shown = new Map<string, OutlineFamily>()
    const family = (familyId: string) => {
      let found = shown.get(familyId)
      if (!found) {
        found = { key: `${box.key}/${familyId}`, familyId, children: [] }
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
    // Children left out (#157): on the family's own entry, or a lone parent's.
    for (const marker of layout.hidden) {
      if (!marker.parents.includes(box.key)) continue
      if (shown.has(marker.familyId) || marker.parents.length === 1) {
        family(marker.familyId).hidden = marker.count
      }
    }
    return {
      key: box.key,
      personId: box.personId,
      parents: [],
      siblings: [],
      families: [...shown.values()],
      otherFamilies: [],
    }
  }

  const focus = people.get(FOCUS_KEY)
  if (!focus) return undefined
  const above = up(focus)
  return { ...down(focus), parents: above.parents, siblings: above.siblings }
}
