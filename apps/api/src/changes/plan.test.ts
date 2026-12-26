import { randomUUID } from 'node:crypto'
import type { Change, Citation, Family, Person, Source } from '@dendrogeny/domain'
import { describe, expect, it } from 'vitest'
import type { Unversioned } from '../records/repository.ts'
import { planChanges, storedRecordsNeeded } from './plan.ts'

// Made-up records (CLAUDE.md).

const cite = (sourceId: string, page?: string): Citation =>
  page === undefined ? { sourceId } : { sourceId, page }

function person(overrides: Partial<Person> = {}): Person {
  return { id: randomUUID(), sex: 'unknown', names: [], version: 1, ...overrides }
}

function family(partners: string[], children: Family['children'] = [], version = 1): Family {
  return { id: randomUUID(), partners, children, version }
}

function unversioned<T extends { version: number }>(record: T): Unversioned<T> {
  const content: Partial<T> = { ...record }
  delete content.version
  return content as Unversioned<T>
}

const create = (type: 'person' | 'family' | 'source', record: { id: string }) =>
  ({ action: 'create', type, record }) as Change
const update = (type: 'person' | 'family' | 'source', record: { id: string }, version = 1) =>
  ({ action: 'update', type, version, record }) as Change
const remove = (type: 'person' | 'family' | 'source', id: string, version = 1): Change => ({
  action: 'delete',
  type,
  id,
  version,
})

const nothingStored = { people: [], families: [] }

function planned(changes: Change[], stored: { people: Person[]; families: Family[] }) {
  const plan = planChanges(changes, stored)
  if (!plan.ok) throw new Error(`Unexpected issues: ${JSON.stringify(plan.issues)}`)
  return plan
}

function issuesOf(changes: Change[], stored: { people: Person[]; families: Family[] }) {
  const plan = planChanges(changes, stored)
  if (plan.ok) throw new Error('Expected issues')
  return plan.issues
}

describe('storedRecordsNeeded', () => {
  it('needs nothing stored for creates, updates and family deletes', () => {
    const changes = [
      create('person', unversioned(person())),
      update('family', unversioned(family([]))),
      remove('family', randomUUID()),
    ]
    expect(storedRecordsNeeded(changes)).toEqual({ people: false, families: false })
  })

  it('needs the families to take a deleted person out of them', () => {
    expect(storedRecordsNeeded([remove('person', randomUUID())])).toEqual({
      people: false,
      families: true,
    })
  })

  it('needs people and families to take out citations of a deleted source', () => {
    expect(storedRecordsNeeded([remove('source', randomUUID())])).toEqual({
      people: true,
      families: true,
    })
  })
})

describe('planChanges: creates and updates', () => {
  it('writes them as they are, with no cascade', () => {
    const ada = unversioned(person())
    const register: Unversioned<Source> = { id: randomUUID(), title: 'Register' }
    const changes = [create('person', ada), update('source', register, 4)]

    expect(planned(changes, nothingStored)).toEqual({
      ok: true,
      writes: [
        { action: 'create', type: 'person', record: ada },
        { action: 'update', type: 'source', version: 4, record: register },
      ],
      requireExisting: [],
      cascades: false,
    })
  })

  it("requires a family's people to exist, unless the request creates them", () => {
    const [stored, child] = [randomUUID(), randomUUID()]
    const ada = unversioned(person())
    const union = unversioned(family([ada.id, stored], [{ personId: child }]))

    expect(
      planned([create('person', ada), create('family', union)], nothingStored).requireExisting,
    ).toEqual([
      { type: 'person', id: stored },
      { type: 'person', id: child },
    ])
  })

  it('requires every cited source to exist, wherever the citation is, once each', () => {
    const [s1, s2, s3, s4] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
    const created: Unversioned<Source> = { id: s4, title: 'New' }
    const ada = unversioned(
      person({
        names: [{ given: 'Ada', citations: [cite(s1)] }],
        events: [{ type: 'birth', citations: [cite(s2), cite(s1, 'p. 2')] }],
        attributes: [{ type: 'occupation', value: 'Weaver', citations: [cite(s3)] }],
        citations: [cite(s4)],
      }),
    )
    const union = unversioned(family([]))
    union.events = [{ type: 'marriage', citations: [cite(s3)] }]
    union.citations = [cite(s1)]

    const plan = planned(
      [create('source', created), update('person', ada), create('family', union)],
      nothingStored,
    )
    expect(plan.requireExisting).toEqual([
      { type: 'source', id: s1 },
      { type: 'source', id: s2 },
      { type: 'source', id: s3 },
    ])
  })
})

describe('planChanges: deleting a person', () => {
  it('takes them out of each family they are a partner in, with their relationships', () => {
    const [p, q, c] = [person(), person(), person()]
    const union = family(
      [p.id, q.id],
      [{ personId: c.id, relationships: { [p.id]: 'adopted', [q.id]: 'birth' } }],
      5,
    )

    const plan = planned([remove('person', p.id, 2)], { people: [], families: [union] })
    expect(plan.cascades).toBe(true)
    expect(plan.writes).toEqual([
      { action: 'delete', type: 'person', id: p.id, version: 2 },
      {
        action: 'update',
        type: 'family',
        version: 5,
        record: {
          id: union.id,
          partners: [q.id],
          children: [{ personId: c.id, relationships: { [q.id]: 'birth' } }],
        },
      },
    ])
  })

  it('takes them out of the family they are a child in', () => {
    const [p, q, c, d] = [person(), person(), person(), person()]
    const union = family([p.id, q.id], [{ personId: c.id }, { personId: d.id }])

    const plan = planned([remove('person', c.id)], { people: [], families: [union] })
    expect(plan.writes[1]).toEqual({
      action: 'update',
      type: 'family',
      version: 1,
      record: { id: union.id, partners: [p.id, q.id], children: [{ personId: d.id }] },
    })
  })

  it('deletes a family left with no partners and no children', () => {
    const [p, c] = [person(), person()]
    const single = family([p.id], [], 3)
    const orphaned = family([], [{ personId: c.id }], 2)

    const plan = planned([remove('person', p.id), remove('person', c.id)], {
      people: [],
      families: [single, orphaned],
    })
    expect(plan.writes.slice(2)).toEqual([
      { action: 'delete', type: 'family', id: single.id, version: 3 },
      { action: 'delete', type: 'family', id: orphaned.id, version: 2 },
    ])
  })

  it('keeps a family with one partner left', () => {
    const [p, q] = [person(), person()]
    const union = family([p.id, q.id])
    const plan = planned([remove('person', p.id)], { people: [], families: [union] })
    expect(plan.writes[1]).toMatchObject({ action: 'update', record: { partners: [q.id] } })
  })

  it('updates a family once when two of its people are deleted', () => {
    const [p, q, c, d] = [person(), person(), person(), person()]
    const union = family([p.id, q.id], [{ personId: c.id }, { personId: d.id }])

    const plan = planned([remove('person', p.id), remove('person', c.id)], {
      people: [],
      families: [union],
    })
    expect(plan.writes).toHaveLength(3)
    expect(plan.writes[2]).toMatchObject({
      record: { partners: [q.id], children: [{ personId: d.id }] },
    })
  })

  it('leaves families they are not in alone', () => {
    const [p, q, r] = [person(), person(), person()]
    const other = family([q.id, r.id])
    const plan = planned([remove('person', p.id)], { people: [], families: [other] })
    expect(plan.writes).toEqual([{ action: 'delete', type: 'person', id: p.id, version: 1 }])
  })

  it('leaves a family the request updates or deletes to the request', () => {
    const [p, q] = [person(), person()]
    const updated = family([p.id, q.id])
    const deleted = family([p.id])
    const changed = { ...unversioned(updated), partners: [q.id] }

    const plan = planned(
      [remove('person', p.id), update('family', changed, 1), remove('family', deleted.id)],
      { people: [], families: [updated, deleted] },
    )
    expect(plan.writes).toEqual([
      { action: 'delete', type: 'person', id: p.id, version: 1 },
      { action: 'update', type: 'family', version: 1, record: changed },
      { action: 'delete', type: 'family', id: deleted.id, version: 1 },
    ])
  })

  it('refuses a family in the request that still names them', () => {
    const [p, q] = [person(), person()]
    const updated = unversioned(family([q.id, p.id]))
    const created = unversioned(family([q.id], [{ personId: p.id }]))

    expect(
      issuesOf([remove('person', p.id), update('family', updated), create('family', created)], {
        people: [],
        families: [],
      }),
    ).toEqual([
      { path: ['changes', 1, 'record', 'partners', 1], code: 'invalid_reference' },
      { path: ['changes', 2, 'record', 'children', 0, 'personId'], code: 'invalid_reference' },
    ])
  })
})

describe('planChanges: deleting a source', () => {
  it('takes every citation of it out of people and families, keeping other citations', () => {
    const [gone, kept] = [randomUUID(), randomUUID()]
    const ada = person({
      names: [{ given: 'Ada', citations: [cite(gone), cite(kept)] }],
      events: [{ type: 'birth', citations: [cite(gone, 'p. 1')] }, { type: 'death' }],
      attributes: [{ type: 'occupation', value: 'Weaver', citations: [cite(gone)] }],
      citations: [cite(gone)],
      notes: ['Unchanged'],
      version: 4,
    })
    const bystander = person({ citations: [cite(kept)] })
    const union = family([ada.id])
    union.events = [{ type: 'marriage', citations: [cite(gone)] }]
    union.citations = [cite(kept), cite(gone)]

    const plan = planned([remove('source', gone)], {
      people: [ada, bystander],
      families: [union],
    })

    expect(plan.cascades).toBe(true)
    expect(plan.writes).toEqual([
      { action: 'delete', type: 'source', id: gone, version: 1 },
      {
        action: 'update',
        type: 'person',
        version: 4,
        record: {
          id: ada.id,
          sex: 'unknown',
          names: [{ given: 'Ada', citations: [cite(kept)] }],
          events: [{ type: 'birth' }, { type: 'death' }],
          attributes: [{ type: 'occupation', value: 'Weaver' }],
          notes: ['Unchanged'],
        },
      },
      {
        action: 'update',
        type: 'family',
        version: 1,
        record: {
          id: union.id,
          partners: [ada.id],
          children: [],
          events: [{ type: 'marriage' }],
          citations: [cite(kept)],
        },
      },
    ])
  })

  it('refuses a record in the request that still cites it', () => {
    const gone = randomUUID()
    const ada = unversioned(person({ events: [{ type: 'birth', citations: [cite(gone)] }] }))
    const union = unversioned(family([]))
    union.citations = [cite(randomUUID()), cite(gone)]

    expect(
      issuesOf([update('person', ada), remove('source', gone), create('family', union)], {
        people: [],
        families: [],
      }),
    ).toEqual([
      {
        path: ['changes', 0, 'record', 'events', 0, 'citations', 0, 'sourceId'],
        code: 'invalid_reference',
      },
      { path: ['changes', 2, 'record', 'citations', 1, 'sourceId'], code: 'invalid_reference' },
    ])
  })

  it('needs no cascade when nothing cites it', () => {
    const plan = planned([remove('source', randomUUID())], {
      people: [person()],
      families: [family([])],
    })
    expect(plan.writes).toHaveLength(1)
  })
})
