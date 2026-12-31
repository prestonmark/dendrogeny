import { describe, expect, it } from 'vitest'
import { MAX_CHANGES, changesResponseSchema, parseChangesRequest } from './changes.ts'
import { familyContentSchema, personContentSchema, sourceContentSchema } from './records.ts'

// Made-up records (CLAUDE.md).

let lastId = 0
/** A new record ID. The domain package has no Node types, so no crypto.randomUUID. */
function newId(): string {
  lastId += 1
  return `00000000-0000-4000-8000-${String(lastId).padStart(12, '0')}`
}

const person = () => ({ id: newId(), sex: 'female', names: [{ given: 'Ada' }] })
const family = (partners: string[] = [], children: string[] = []) => ({
  id: newId(),
  partners,
  children: children.map((personId) => ({ personId })),
})
const source = () => ({ id: newId(), title: 'Parish register' })

function issuesOf(body: unknown) {
  const result = parseChangesRequest(body)
  if (result.success) throw new Error('Expected the request to fail')
  return result.issues
}

describe('the content schemas', () => {
  it('are the record schemas without the version', () => {
    expect(personContentSchema.safeParse(person()).success).toBe(true)
    expect(familyContentSchema.safeParse(family()).success).toBe(true)
    expect(sourceContentSchema.safeParse(source()).success).toBe(true)
  })

  it("keep a family's own checks", () => {
    const child = newId()
    const twice = { ...family([], [child]), children: [{ personId: child }, { personId: child }] }
    expect(familyContentSchema.safeParse(twice).success).toBe(false)
  })
})

describe('parseChangesRequest: valid requests', () => {
  it('accepts a create, update and delete of each type', () => {
    const ada = person()
    const register = source()
    const body = {
      changes: [
        { action: 'create', type: 'person', record: ada },
        { action: 'create', type: 'family', record: family([ada.id]) },
        { action: 'create', type: 'source', record: register },
        { action: 'update', type: 'person', version: 2, record: person() },
        { action: 'update', type: 'family', version: 1, record: family() },
        { action: 'update', type: 'source', version: 7, record: source() },
        { action: 'delete', type: 'person', id: newId(), version: 1 },
        { action: 'delete', type: 'family', id: newId(), version: 3 },
        { action: 'delete', type: 'source', id: newId(), version: 1 },
      ],
    }

    const result = parseChangesRequest(body)
    expect(result.success).toBe(true)
    expect(result.success && result.data).toEqual(body)
  })

  it('keeps relationships keyed by partner, and raw GEDCOM at any depth', () => {
    const [a, b, child] = [newId(), newId(), newId()]
    const record = {
      ...family([a, b]),
      children: [{ personId: child, relationships: { [a]: 'adopted', [b]: 'birth' } }],
      raw: [{ tag: '_X', children: [{ tag: '_Y', value: 'deep', children: [] }] }],
    }
    const result = parseChangesRequest({ changes: [{ action: 'create', type: 'family', record }] })
    expect(result.success && result.data.changes[0]).toEqual({
      action: 'create',
      type: 'family',
      record,
    })
  })

  it(`accepts up to ${String(MAX_CHANGES)} changes`, () => {
    const changes = Array.from({ length: MAX_CHANGES }, () => ({
      action: 'create',
      type: 'person',
      record: person(),
    }))
    expect(parseChangesRequest({ changes }).success).toBe(true)
  })
})

describe('parseChangesRequest: invalid requests', () => {
  it('refuses no changes, and too many', () => {
    expect(issuesOf({ changes: [] })).toEqual([{ path: ['changes'], code: 'too_small' }])
    const changes = Array.from({ length: MAX_CHANGES + 1 }, () => ({
      action: 'create',
      type: 'person',
      record: person(),
    }))
    expect(issuesOf({ changes })).toEqual([{ path: ['changes'], code: 'too_big' }])
  })

  it.each([
    ['not an object', 'just text', [{ path: [], code: 'invalid_type' }]],
    ['no changes', {}, [{ path: ['changes'], code: 'invalid_type' }]],
    [
      'an unknown action',
      { changes: [{ action: 'merge', type: 'person', id: 'x' }] },
      [{ path: ['changes', 0, 'action'], code: 'invalid_union' }],
    ],
    [
      'an unknown type',
      { changes: [{ action: 'create', type: 'place', record: {} }] },
      [{ path: ['changes', 0, 'type'], code: 'invalid_union' }],
    ],
    [
      'a version that is not a whole number from 1',
      { changes: [{ action: 'delete', type: 'person', id: newId(), version: 0 }] },
      [{ path: ['changes', 0, 'version'], code: 'too_small' }],
    ],
    [
      'a malformed ID',
      { changes: [{ action: 'delete', type: 'source', id: 'S1', version: 1 }] },
      [{ path: ['changes', 0, 'id'], code: 'invalid_format' }],
    ],
  ])('refuses %s', (_, body, issues) => {
    expect(issuesOf(body)).toEqual(issues)
  })

  it('refuses over-long text, naming the field but not the value', () => {
    const record = { ...person(), names: [{ given: 'Zebedee', surname: 'Q'.repeat(501) }] }
    const issues = issuesOf({ changes: [{ action: 'create', type: 'person', record }] })

    expect(issues).toEqual([
      { path: ['changes', 0, 'record', 'names', 0, 'surname'], code: 'too_big' },
    ])
    expect(JSON.stringify(issues)).not.toContain('QQQ')
  })

  it("gives the message of the schema's own checks, which never quote the request", () => {
    const record = { ...person(), names: [{ type: 'birth' }] }
    expect(
      issuesOf({ changes: [{ action: 'update', type: 'person', version: 1, record }] }),
    ).toEqual([
      {
        path: ['changes', 0, 'record', 'names', 0],
        code: 'custom',
        message: 'A name needs a given name, surname or nickname',
      },
    ])
  })

  it.each([
    [
      'on a change',
      { action: 'delete', type: 'person', id: newId(), version: 1, reason: 'Zebedee' },
      ['changes', 0],
    ],
    [
      'on a record',
      { action: 'create', type: 'source', record: { ...source(), Zebedee: 'x' } },
      ['changes', 0, 'record'],
    ],
    [
      'deep in a record',
      {
        action: 'create',
        type: 'person',
        record: { ...person(), events: [{ type: 'birth', place: { name: 'Esterland', zip: 1 } }] },
      },
      ['changes', 0, 'record', 'events', 0, 'place'],
    ],
    [
      'in a date',
      {
        action: 'create',
        type: 'person',
        record: {
          ...person(),
          events: [
            { type: 'birth', date: { kind: 'phrase', phrase: 'spring', original: 'x', era: 1 } },
          ],
        },
      },
      ['changes', 0, 'record', 'events', 0, 'date'],
    ],
    [
      'as a version inside the record, which belongs on the change',
      { action: 'update', type: 'person', version: 1, record: { ...person(), version: 1 } },
      ['changes', 0, 'record'],
    ],
    ['at the top', { action: 'create', type: 'person', record: person() }, []],
  ])('refuses an unknown field %s, at the path of the object holding it', (_, change, path) => {
    // The field's name isn't given: a client could put anything there, a person's name included.
    const body = path.length === 0 ? { changes: [change], dryRun: true } : { changes: [change] }
    expect(issuesOf(body)).toEqual([{ path, code: 'unrecognized_keys' }])
  })

  it('refuses a request that names one record twice', () => {
    const ada = person()
    const issues = issuesOf({
      changes: [
        { action: 'create', type: 'person', record: ada },
        { action: 'create', type: 'source', record: source() },
        { action: 'delete', type: 'person', id: ada.id, version: 1 },
      ],
    })
    expect(issues).toEqual([
      { path: ['changes', 2], code: 'custom', message: 'This record is already in the request' },
    ])
  })

  it('allows the same ID as two types of record', () => {
    const id = newId()
    const result = parseChangesRequest({
      changes: [
        { action: 'create', type: 'person', record: { ...person(), id } },
        { action: 'create', type: 'source', record: { ...source(), id } },
      ],
    })
    expect(result.success).toBe(true)
  })

  it('never puts submitted text in an issue', () => {
    const secret = 'Zebedee Quillfeather'
    const bodies = [
      { changes: [{ action: secret, type: 'person' }] },
      { changes: [{ action: 'create', type: secret, record: {} }] },
      { changes: [{ action: 'create', type: 'person', record: { ...person(), sex: secret } }] },
      { changes: [{ action: 'delete', type: 'person', id: secret, version: 1 }] },
      { changes: [{ action: 'create', type: 'person', record: { ...person(), [secret]: 1 } }] },
    ]
    for (const body of bodies) {
      const issues = issuesOf(body)
      expect(issues.length).toBeGreaterThan(0)
      expect(JSON.stringify(issues)).not.toContain('Zebedee')
    }
  })
})

describe('changesResponseSchema', () => {
  it('describes the new tree version and each record changed', () => {
    const body = {
      treeVersion: 5,
      records: [
        { type: 'person', id: newId(), version: 1 },
        { type: 'source', id: newId(), deleted: true },
      ],
    }
    expect(changesResponseSchema.parse(body)).toEqual(body)
  })

  it('names the history entry that recorded the changes (#195)', () => {
    const body = {
      treeVersion: 5,
      entryId: '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b',
      records: [{ type: 'person', id: newId(), version: 1 }],
    }
    expect(changesResponseSchema.parse(body)).toEqual(body)
  })
})

// Undo and restore (#198).

describe('parseChangesRequest: undo and restore', () => {
  const ENTRY = '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b'

  it('accepts a label saying what the changes undo, restore or merge', () => {
    const changes = [{ action: 'create', type: 'person', record: person() }]
    for (const about of [
      { kind: 'undo', entryId: ENTRY },
      { kind: 'restore', entryId: ENTRY, type: 'person', id: newId() },
      { kind: 'merge', kept: newId(), merged: newId() },
    ]) {
      const result = parseChangesRequest({ changes, about })
      expect(result).toEqual({ success: true, data: { changes, about } })
    }
  })

  it('refuses a label it does not know, or one with anything missing or added', () => {
    const changes = [{ action: 'create', type: 'person', record: person() }]
    for (const about of [
      { kind: 'tidy', entryId: ENTRY },
      { kind: 'undo' },
      { kind: 'undo', entryId: 'not-an-id' },
      { kind: 'undo', entryId: ENTRY, note: 'Extra' },
      { kind: 'restore', entryId: ENTRY },
      { kind: 'merge', kept: newId() },
      { kind: 'merge', kept: newId(), merged: 'not-an-id' },
      'undo',
    ]) {
      const issues = issuesOf({ changes, about })
      expect(issues[0]?.path[0]).toBe('about')
      expect(JSON.stringify(issues)).not.toContain('Extra')
    }
  })

  it('accepts the version a record made again was deleted at, on creates only', () => {
    const made = { action: 'create', type: 'person', record: person(), deletedVersion: 3 }
    expect(parseChangesRequest({ changes: [made] })).toEqual({
      success: true,
      data: { changes: [made] },
    })
    expect(parseChangesRequest({ changes: [{ ...made, deletedVersion: 0 }] }).success).toBe(false)
    const update = { ...made, action: 'update', version: 3 }
    expect(parseChangesRequest({ changes: [update] }).success).toBe(false)
  })
})

// Photos and documents (ADR 0015, #233).

describe('parseChangesRequest: photos and documents', () => {
  const photo = () => ({
    id: newId(),
    fileId: newId(),
    format: 'png',
    size: 1_000,
    width: 20,
    height: 10,
  })

  it('accepts creating, updating and deleting them, and links to them', () => {
    const added = photo()
    const body = {
      changes: [
        { action: 'create', type: 'media', record: added },
        { action: 'update', type: 'media', version: 2, record: { ...photo(), title: 'The mill' } },
        { action: 'delete', type: 'media', id: newId(), version: 3 },
        {
          action: 'update',
          type: 'person',
          version: 1,
          record: { ...person(), media: [added.id] },
        },
      ],
    }
    const result = parseChangesRequest(body)
    expect(result.success && result.data).toEqual(body)
  })

  it('checks them as strictly as other records, by path and never by value', () => {
    const record = { ...photo(), format: 'heic', fileName: 'Ada at the mill.heic' }
    const issues = issuesOf({ changes: [{ action: 'create', type: 'media', record }] })
    expect(issues).toContainEqual({
      path: ['changes', 0, 'record', 'format'],
      code: 'invalid_value',
    })
    expect(JSON.stringify(issues)).not.toContain('Ada at the mill')

    const named = { ...photo(), fileName: 'Ada at the mill.png' }
    expect(issuesOf({ changes: [{ action: 'create', type: 'media', record: named }] })).toEqual([
      { path: ['changes', 0, 'record'], code: 'unrecognized_keys' },
    ])
  })
})
