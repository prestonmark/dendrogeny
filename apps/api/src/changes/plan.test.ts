import { randomUUID } from 'node:crypto'
import type {
  Change,
  Citation,
  Family,
  Media,
  Person,
  RecordType,
  Source,
} from '@dendrogeny/domain'
import { describe, expect, it } from 'vitest'
import type { Unversioned } from '../records/repository.ts'
import { planChanges, recordsToRead, storedRecordsNeeded, type StoredRecords } from './plan.ts'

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

const create = (type: RecordType, record: { id: string }) =>
  ({ action: 'create', type, record }) as Change
const update = (type: RecordType, record: { id: string }, version = 1) =>
  ({ action: 'update', type, version, record }) as Change
const remove = (type: RecordType, id: string, version = 1): Change => ({
  action: 'delete',
  type,
  id,
  version,
})

const nothingStored: StoredRecords = {
  people: [],
  families: [],
  sources: [],
  media: [],
  current: [],
}

function planned(changes: Change[], stored: Partial<StoredRecords>) {
  const plan = planChanges(changes, { ...nothingStored, ...stored })
  if (!plan.ok) throw new Error(`Unexpected problems: ${JSON.stringify(plan)}`)
  return plan
}

function issuesOf(changes: Change[], stored: Partial<StoredRecords>) {
  const plan = planChanges(changes, { ...nothingStored, ...stored })
  if (plan.ok || !plan.issues) throw new Error('Expected issues')
  return plan.issues
}

function conflictsOf(changes: Change[], stored: Partial<StoredRecords>) {
  const plan = planChanges(changes, { ...nothingStored, ...stored })
  if (plan.ok || !plan.conflicts) throw new Error('Expected conflicts')
  return plan.conflicts
}

describe('storedRecordsNeeded', () => {
  const nothing = { people: false, families: false, sources: false, media: false }

  it('needs nothing stored for creates, updates and family deletes', () => {
    const changes = [
      create('person', unversioned(person())),
      update('family', unversioned(family([]))),
      remove('family', randomUUID()),
    ]
    expect(storedRecordsNeeded(changes, [])).toEqual(nothing)
  })

  it('needs the families to take a deleted person out of them', () => {
    expect(storedRecordsNeeded([remove('person', randomUUID())], [])).toEqual({
      ...nothing,
      families: true,
    })
  })

  it('needs people and families to take out citations of a deleted source', () => {
    expect(storedRecordsNeeded([remove('source', randomUUID())], [])).toEqual({
      ...nothing,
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
      files: [],
      media: [],
      pinned: false,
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
    expect(plan.pinned).toBe(true)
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

    expect(plan.pinned).toBe(true)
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

// Photos and documents (ADR 0015, #233). A record lists the media it's linked to. Links it
// already has aren't checked again, as the version it's updated from had them; only new ones are.

function photo(overrides: Partial<Media> = {}): Media {
  return {
    id: randomUUID(),
    fileId: randomUUID(),
    format: 'jpeg',
    size: 1_000,
    width: 20,
    height: 10,
    version: 1,
    ...overrides,
  }
}

const linked = (count: number, mediaId: string) =>
  Array.from({ length: count }, () => person({ media: [mediaId] }))

describe('recordsToRead: the stored copies a plan compares with', () => {
  it('names media changed, and every family and source updated, for the media they list', () => {
    const [edited, gone] = [photo(), photo()]
    const union = { ...family([]), media: [randomUUID()] }
    // One listing none may have had some, which the history says were unlinked (#243).
    const register = { id: randomUUID(), title: 'Register' }
    expect(
      recordsToRead([
        update('media', unversioned(edited)),
        remove('media', gone.id),
        update('family', unversioned(union)),
        update('source', register),
      ]),
    ).toEqual([
      { type: 'media', id: edited.id },
      { type: 'media', id: gone.id },
      { type: 'family', id: union.id },
      { type: 'source', id: register.id },
    ])
  })

  it('names every person updated or deleted, for the main photo they have (#240)', () => {
    const [ada, goneId] = [person(), randomUUID()]
    expect(recordsToRead([update('person', unversioned(ada)), remove('person', goneId)])).toEqual([
      { type: 'person', id: ada.id },
      { type: 'person', id: goneId },
    ])
  })

  it('names nothing for records created, or families and sources deleted', () => {
    expect(
      recordsToRead([
        create('media', unversioned(photo())),
        create('person', unversioned(person({ media: [randomUUID()] }))),
        remove('family', randomUUID()),
        remove('source', randomUUID()),
      ]),
    ).toEqual([])
  })
})

describe('storedRecordsNeeded: photos and documents', () => {
  const nothing = { people: false, families: false, sources: false, media: false }
  const everything = { people: true, families: true, sources: true, media: true }

  it('needs every record that can be linked, to delete one', () => {
    const gone = photo()
    expect(
      storedRecordsNeeded([remove('media', gone.id)], [{ type: 'media', record: gone }]),
    ).toEqual({ ...everything, media: false })
  })

  it('needs everything to link one already in the tree, to count what it is linked to', () => {
    const old = randomUUID()
    const ada = person({ media: [old] })
    const more = unversioned({ ...ada, media: [old, randomUUID()] })
    expect(
      storedRecordsNeeded([update('person', more)], [{ type: 'person', record: ada }]),
    ).toEqual(everything)
    expect(storedRecordsNeeded([create('person', more)], [])).toEqual(everything)
  })

  it('needs nothing to add a photo and link it in one request, or for links already there', () => {
    const [added, old] = [photo(), randomUUID()]
    const ada = person({ media: [old] })
    const changes = [
      create('media', unversioned(added)),
      update('person', unversioned({ ...ada, media: [added.id, old] })),
    ]
    expect(storedRecordsNeeded(changes, [{ type: 'person', record: ada }])).toEqual(nothing)
  })
})

describe('planChanges: adding a photo', () => {
  it('starts using its file, which must be the format and size it says', () => {
    const added = photo()
    const plan = planned([create('media', unversioned(added))], {})
    expect(plan).toEqual({
      ok: true,
      writes: [{ action: 'create', type: 'media', record: unversioned(added) }],
      requireExisting: [],
      files: [
        {
          action: 'use',
          usedBy: { type: 'media', id: added.id },
          fileId: added.fileId,
          format: 'jpeg',
          size: 1_000,
        },
      ],
      media: [{ id: added.id, change: 'added', fileId: added.fileId, format: 'jpeg' }],
      pinned: false,
    })
  })

  it('refuses one file for two photos', () => {
    const first = photo()
    const second = photo({ fileId: first.fileId })
    expect(
      issuesOf([create('media', unversioned(first)), create('media', unversioned(second))], {}),
    ).toEqual([{ path: ['changes', 1, 'record', 'fileId'], code: 'invalid_reference' }])
  })
})

describe('planChanges: editing a photo', () => {
  it('writes its details and leaves its file alone', () => {
    const old = photo({ version: 4 })
    const titled = { ...unversioned(old), title: 'The mill' }
    const plan = planned([update('media', titled, 4)], {
      current: [{ type: 'media', record: old }],
    })
    expect(plan.writes).toEqual([{ action: 'update', type: 'media', version: 4, record: titled }])
    expect(plan.files).toEqual([])
    expect(plan.pinned).toBe(false)
  })

  it.each([
    ['fileId', { fileId: randomUUID() }],
    ['format', { format: 'png' }],
    ['size', { size: 2_000 }],
    ['width', { width: 21 }],
    ['height', { height: 11 }],
  ] as const)('refuses another %s, as a file never changes', (field, change) => {
    const old = photo()
    expect(
      issuesOf([update('media', { ...unversioned(old), ...change })], {
        current: [{ type: 'media', record: old }],
      }),
    ).toEqual([{ path: ['changes', 0, 'record', field], code: 'file_changed' }])
  })

  it('reports a conflict when it has changed or gone, without comparing files', () => {
    const old = photo({ version: 5 })
    const edited = update('media', unversioned(photo({ id: old.id })), 4)
    expect(conflictsOf([edited], { current: [{ type: 'media', record: old }] })).toEqual([
      { type: 'media', id: old.id, reason: 'changed', currentVersion: 5 },
    ])
    expect(conflictsOf([edited], {})).toEqual([{ type: 'media', id: old.id, reason: 'deleted' }])
  })
})

describe('planChanges: linking photos', () => {
  it('needs a new link to be to a photo in the tree', () => {
    const [inTree, missing] = [photo(), randomUUID()]
    const ada = person({ media: [inTree.id, missing] })
    const changes = [create('person', unversioned(ada))]
    expect(conflictsOf(changes, { media: [inTree] })).toEqual([
      { type: 'media', id: missing, reason: 'missing' },
    ])

    const plan = planned(changes, { media: [inTree, photo({ id: missing })] })
    // Checked by reading, so the write must be refused if the tree has changed since.
    expect(plan.pinned).toBe(true)
    expect(plan.requireExisting).toEqual([])
  })

  it('leaves links a record already had alone, however many there are', () => {
    const media = Array.from({ length: 500 }, () => randomUUID())
    const ada = person({ media })
    const renamed = { ...unversioned(ada), names: [{ given: 'Ada' }] }
    const plan = planned([update('person', renamed)], {
      current: [{ type: 'person', record: ada }],
    })
    expect(plan.writes).toHaveLength(1)
    expect(plan.pinned).toBe(false)
  })

  it('reports a conflict when the record itself has changed or gone', () => {
    const ada = person({ media: [randomUUID()], version: 3 })
    const changes = [update('person', unversioned(ada), 2)]
    expect(conflictsOf(changes, { current: [{ type: 'person', record: ada }] })).toEqual([
      { type: 'person', id: ada.id, reason: 'changed', currentVersion: 3 },
    ])
    expect(conflictsOf(changes, {})).toEqual([{ type: 'person', id: ada.id, reason: 'deleted' }])
  })

  it('refuses a link to a photo the request deletes', () => {
    const gone = photo()
    const register = { id: randomUUID(), title: 'Register', media: [randomUUID(), gone.id] }
    expect(
      issuesOf([remove('media', gone.id), create('source', register)], {
        media: [gone, photo({ id: register.media[0] })],
        current: [{ type: 'media', record: gone }],
      }),
    ).toEqual([{ path: ['changes', 1, 'record', 'media', 1], code: 'invalid_reference' }])
  })

  it('allows 50 records for one photo, of any kind, and refuses another', () => {
    const group = photo()
    const union = { ...family([]), media: [group.id] }
    const register: Source = { id: randomUUID(), title: 'Register', media: [group.id], version: 1 }
    const other = photo()
    const ada = unversioned(person({ media: [other.id, group.id] }))
    const stored = { families: [union], sources: [register], media: [group, other] }

    expect(
      planned([create('person', ada)], { ...stored, people: linked(47, group.id) }).writes,
    ).toHaveLength(1)
    expect(issuesOf([create('person', ada)], { ...stored, people: linked(48, group.id) })).toEqual([
      { path: ['changes', 0, 'record', 'media', 1], code: 'too_many_links' },
    ])
  })

  it('counts links as they will be: one moved to another person is still one', () => {
    const group = photo()
    const people = linked(50, group.id)
    const [first, second] = people as [Person, Person]
    const kept = unversioned(person())
    const takesOver = create('person', { ...kept, media: [group.id] } as { id: string })
    const stored = {
      people,
      media: [group],
      current: [{ type: 'person' as const, record: second }],
    }

    expect(planned([takesOver, remove('person', first.id)], stored).ok).toBe(true)
    const unlinked = unversioned({ ...second, media: [] })
    expect(planned([takesOver, update('person', unlinked)], stored).ok).toBe(true)
    expect(issuesOf([takesOver], stored)).toHaveLength(1)
  })

  it('counts links to a photo added in the same request', () => {
    const added = photo()
    const people = linked(51, added.id).map((record) => create('person', unversioned(record)))
    const changes = [create('media', unversioned(added)), ...people]
    expect(planned(changes.slice(0, 51), {}).writes).toHaveLength(51)
    expect(issuesOf(changes, {})).toHaveLength(51)
  })
})

describe('planChanges: deleting a photo', () => {
  it('takes it off every person, family and source, and stops using its file', () => {
    const [gone, kept] = [photo({ version: 2 }), randomUUID()]
    const ada = person({ media: [gone.id, kept], notes: ['Unchanged'], version: 4 })
    const bystander = person({ media: [kept] })
    const union = { ...family([ada.id]), media: [gone.id] }
    const register: Source = { id: randomUUID(), title: 'Register', media: [gone.id], version: 3 }

    const plan = planned([remove('media', gone.id, 2)], {
      people: [ada, bystander],
      families: [union],
      sources: [register],
      current: [{ type: 'media', record: gone }],
    })
    expect(plan.pinned).toBe(true)
    expect(plan.files).toEqual([
      { action: 'release', usedBy: { type: 'media', id: gone.id }, fileId: gone.fileId },
    ])
    expect(plan.writes).toEqual([
      { action: 'delete', type: 'media', id: gone.id, version: 2 },
      {
        action: 'update',
        type: 'person',
        version: 4,
        record: { id: ada.id, sex: 'unknown', names: [], media: [kept], notes: ['Unchanged'] },
      },
      {
        action: 'update',
        type: 'family',
        version: 1,
        record: { id: union.id, partners: [ada.id], children: [] },
      },
      {
        action: 'update',
        type: 'source',
        version: 3,
        record: { id: register.id, title: 'Register' },
      },
    ])
  })

  it('keeps a family that already had nobody in it', () => {
    const gone = photo()
    const empty = { ...family([]), media: [gone.id] }
    const plan = planned([remove('media', gone.id)], {
      families: [empty],
      current: [{ type: 'media', record: gone }],
    })
    expect(plan.writes[1]).toMatchObject({ action: 'update', type: 'family' })
  })

  it('leaves a record the request updates or deletes to the request', () => {
    const gone = photo()
    const [ada, bea] = [person({ media: [gone.id] }), person({ media: [gone.id] })]
    const without = unversioned(person({ id: ada.id }))
    const plan = planned(
      [remove('media', gone.id), update('person', without), remove('person', bea.id)],
      { people: [ada, bea], current: [{ type: 'media', record: gone }] },
    )
    expect(plan.writes).toHaveLength(3)
  })

  it('updates a record once when a photo, a source and a person it names all go', () => {
    const [gone, bea, register] = [photo(), person(), randomUUID()]
    const union = {
      ...family([randomUUID(), bea.id]),
      media: [gone.id],
      citations: [cite(register)],
    }
    const plan = planned(
      [remove('media', gone.id), remove('person', bea.id), remove('source', register)],
      { families: [union], current: [{ type: 'media', record: gone }] },
    )
    expect(plan.writes.slice(3)).toEqual([
      {
        action: 'update',
        type: 'family',
        version: 1,
        record: { id: union.id, partners: [union.partners[0]], children: [] },
      },
    ])
  })

  it('reports a conflict when it has already gone', () => {
    const id = randomUUID()
    expect(conflictsOf([remove('media', id)], {})).toEqual([
      { type: 'media', id, reason: 'deleted' },
    ])
  })

  it('deletes a person with 500 photos without touching any of them', () => {
    const plan = planned([remove('person', randomUUID())], { families: [] })
    expect(plan.writes).toHaveLength(1)
    expect(plan.files).toEqual([])
  })
})

// A main photo is a file of its own on the person (ADR 0015, #240).
describe('planChanges: main photos', () => {
  type Main = NonNullable<Person['mainPhoto']>
  const main = (overrides: Partial<Main> = {}): Main => ({
    fileId: randomUUID(),
    size: 30_000,
    mediaId: randomUUID(),
    ...overrides,
  })
  const use = (by: Person, { fileId, size }: Main) => ({
    action: 'use',
    usedBy: { type: 'person', id: by.id },
    fileId,
    format: 'jpeg',
    size,
  })
  const release = (by: Person, { fileId }: Main) => ({
    action: 'release',
    usedBy: { type: 'person', id: by.id },
    fileId,
  })
  const current = (...people: Person[]) => ({
    current: people.map((record) => ({ type: 'person' as const, record })),
  })

  it('starts using one, for someone new or already there', () => {
    const [first, second] = [main(), main()]
    const [ada, bea] = [person({ mainPhoto: first }), person()]
    const changes = [
      create('person', unversioned(ada)),
      update('person', { ...unversioned(bea), mainPhoto: second } as { id: string }),
    ]
    const plan = planned(changes, current(bea))
    expect(plan.files).toEqual([use(ada, first), use(bea, second)])
    // Nothing else is read for it, so adding one is quick in a large tree.
    expect(plan.pinned).toBe(false)
    expect(plan.requireExisting).toEqual([])
  })

  it('stops using one replaced, removed, or deleted with its person', () => {
    const [old, next] = [main(), main()]
    const ada = person({ mainPhoto: old })
    const without = unversioned({ ...ada, mainPhoto: undefined })
    expect(
      planned([update('person', { ...unversioned(ada), mainPhoto: next } as Person)], current(ada))
        .files,
    ).toEqual([use(ada, next), release(ada, old)])
    expect(planned([update('person', without)], current(ada)).files).toEqual([release(ada, old)])
    expect(planned([remove('person', ada.id)], current(ada)).files).toEqual([release(ada, old)])
  })

  it('leaves the file alone when something else about them changes', () => {
    const ada = person({ mainPhoto: main() })
    const renamed = { ...unversioned(ada), names: [{ given: 'Ada' }] }
    expect(planned([update('person', renamed)], current(ada)).files).toEqual([])
  })

  it('moves one between two people in a request, as merging does, without touching its file', () => {
    const theirs = main()
    const [ada, again] = [person(), person({ mainPhoto: theirs })]
    const merging = [
      update('person', { ...unversioned(ada), mainPhoto: theirs } as { id: string }),
      remove('person', again.id),
    ]
    expect(planned(merging, current(ada, again)).files).toEqual([])
  })

  it('stops using the merged person’s when the kept person has their own', () => {
    const [ada, again] = [person({ mainPhoto: main() }), person({ mainPhoto: main() })]
    const merging = [update('person', unversioned(ada)), remove('person', again.id)]
    expect(planned(merging, current(ada, again)).files).toEqual([
      release(again, again.mainPhoto as Main),
    ])
  })

  it('keeps it when the photo it came from is deleted or unlinked', () => {
    const mill = photo()
    const ada = person({ media: [mill.id], mainPhoto: main({ mediaId: mill.id }) })
    const plan = planned([remove('media', mill.id)], {
      people: [ada],
      current: [{ type: 'media', record: mill }],
    })
    expect(plan.writes[1]).toMatchObject({ record: { id: ada.id, mainPhoto: ada.mainPhoto } })
    expect(plan.files.map(({ fileId }) => fileId)).toEqual([mill.fileId])
  })

  it('refuses one file for two people, or for a person and a photo', () => {
    const shared = main()
    const [ada, bea] = [person({ mainPhoto: shared }), person({ mainPhoto: shared })]
    const issue = {
      path: ['changes', 1, 'record', 'mainPhoto', 'fileId'],
      code: 'invalid_reference',
    }
    expect(
      issuesOf(
        [ada, bea].map((each) => create('person', unversioned(each))),
        {},
      ),
    ).toEqual([issue])
    const mill = photo({ fileId: shared.fileId })
    expect(
      issuesOf([create('media', unversioned(mill)), create('person', unversioned(ada))], {}),
    ).toEqual([issue])
  })

  it('refuses another size for the file they have, as a file never changes', () => {
    const ada = person({ mainPhoto: main() })
    const resized = { ...unversioned(ada), mainPhoto: { ...(ada.mainPhoto as Main), size: 9 } }
    expect(issuesOf([update('person', resized)], current(ada))).toEqual([
      { path: ['changes', 0, 'record', 'mainPhoto', 'size'], code: 'file_changed' },
    ])
  })
})

// What an entry says of photos and documents, for the lists of changes (ADR 0014, #243).
describe('planChanges: what the history says of photos', () => {
  const said = ({ id, fileId, format }: Media, change: string) => ({ id, change, fileId, format })

  it('says which were added, edited and deleted, once each, whatever they were linked to', () => {
    const [added, edited, gone] = [photo(), photo(), photo({ format: 'pdf' })]
    const ada = person({ media: [gone.id] })
    const plan = planned(
      [
        create('media', unversioned(added)),
        update('media', unversioned({ ...edited, title: 'The mill' })),
        remove('media', gone.id),
        update('person', unversioned({ ...ada, media: [added.id, edited.id] })),
      ],
      {
        media: [edited, gone],
        current: [
          { type: 'media', record: edited },
          { type: 'media', record: gone },
          { type: 'person', record: ada },
        ],
      },
    )
    expect(plan.media).toEqual([
      said(added, 'added'),
      said(edited, 'edited'),
      said(gone, 'deleted'),
    ])
  })

  it('says which were linked and unlinked, and both for one that moved', () => {
    const [mill, fair, kept] = [photo(), photo(), photo()]
    const ada = person({ media: [kept.id, mill.id] })
    const bea = person()
    const plan = planned(
      [
        update('person', unversioned({ ...ada, media: [kept.id, fair.id] })),
        update('person', unversioned({ ...bea, media: [mill.id] })),
      ],
      {
        media: [mill, fair, kept],
        current: [
          { type: 'person', record: ada },
          { type: 'person', record: bea },
        ],
      },
    )
    expect(plan.media).toEqual([said(fair, 'linked'), said(mill, 'linked'), said(mill, 'unlinked')])
  })

  it('says nothing of photos someone was added or deleted with, or of links left alone', () => {
    const mill = photo()
    const [ada, bea, cal] = [1, 2, 3].map(() => person({ media: [mill.id] }))
    if (!ada || !bea || !cal) throw new Error('expected three people')
    const plan = planned(
      [
        remove('person', ada.id),
        update('person', unversioned(bea)),
        create('person', unversioned(cal)),
      ],
      {
        media: [mill],
        current: [
          { type: 'person', record: ada },
          { type: 'person', record: bea },
        ],
      },
    )
    expect(plan.media).toEqual([])
  })

  it('leaves out of a very large change all but the first 100', () => {
    const many = Array.from({ length: 120 }, () => photo())
    const ada = person({ media: many.map(({ id }) => id) })
    const plan = planned([update('person', unversioned({ ...ada, media: [] }))], {
      media: many,
      current: [{ type: 'person', record: ada }],
    })
    expect(plan.media).toHaveLength(100)
  })
})
