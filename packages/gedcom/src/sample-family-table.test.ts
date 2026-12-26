import { describe, expect, it } from 'vitest'
// The domain package's test copy of the sample family, which its graph tests use.
import { SAMPLE_FAMILIES, SAMPLE_PEOPLE } from '../../domain/src/sample-family.test-data.ts'
import { fixture } from './test-helpers.ts'

describe("the domain package's table of the sample family", () => {
  it('matches fixtures/synthetic/sample-family-5.5.1.ged', () => {
    const tree = fixture('sample-family-5.5.1.ged')
    const gedcomIds = new Map(tree.people.map((person) => [person.id, person.gedcomId ?? '']))
    const id = (personId: string) => gedcomIds.get(personId) ?? ''

    expect(tree.people.map((person) => ({ id: person.gedcomId, sex: person.sex }))).toEqual(
      SAMPLE_PEOPLE,
    )
    expect(
      tree.families.map((family) => ({
        id: family.gedcomId,
        partners: family.partners.map(id),
        children: family.children.map((child) =>
          child.relationships
            ? {
                personId: id(child.personId),
                relationships: Object.fromEntries(
                  Object.entries(child.relationships).map(([partner, type]) => [id(partner), type]),
                ),
              }
            : { personId: id(child.personId) },
        ),
      })),
    ).toEqual(SAMPLE_FAMILIES)
  })
})
