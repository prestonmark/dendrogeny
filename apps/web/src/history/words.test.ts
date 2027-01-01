import type { HistoryEntry, HistoryMedia, HistoryRecord, TreeGraph } from '@dendrogeny/domain'
import { describe, expect, it } from 'vitest'
import { actorWords, entrySummary, formatWhen, memberWords, summaryText } from './words.ts'

// What the history says of each entry (#197): who, when, and a summary in plain English.
// Made-up people only.

const id = (n: number) => `55555555-5555-4555-8555-${String(n).padStart(12, '0')}`
const IVY = id(1)
const ROWAN = id(2)
const WREN = id(3)
const FERN = id(4)
const GONE = id(9)
const FAMILY = id(101)
const SOURCE = id(201)
const ENTRY = '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b'

const GRAPH: TreeGraph = {
  treeVersion: 5,
  people: [
    { id: IVY, sex: 'female', name: 'Ivy Larkspur' },
    { id: ROWAN, sex: 'male', name: 'Rowan Larkspur' },
    { id: WREN, sex: 'unknown', name: 'Wren Larkspur' },
    { id: FERN, sex: 'unknown', name: '' },
  ],
  families: [{ id: FAMILY, partners: [IVY, ROWAN], children: [{ personId: WREN }] }],
}

const base = { entryId: ENTRY, at: '2026-12-30T10:00:00.000Z', by: { kind: 'member' as const } }

function edit(records: HistoryRecord[]): HistoryEntry {
  return { ...base, kind: 'edit', treeVersion: 5, records }
}

const record = (
  type: HistoryRecord['type'],
  recordId: string,
  action: HistoryRecord['action'],
): HistoryRecord => ({ type, id: recordId, action, version: 1 })

const text = (entry: HistoryEntry) => summaryText(entrySummary(entry, GRAPH))

describe('actorWords', () => {
  it.each([
    [{ kind: 'member', you: true, name: 'Ivy' }, 'You'],
    [{ kind: 'member', name: 'Ivy L.', email: 'ivy@example.com' }, 'Ivy L.'],
    [{ kind: 'member', email: 'ivy@example.com' }, 'ivy@example.com'],
    [{ kind: 'member' }, 'A member'],
    [{ kind: 'former' }, 'A former member'],
    [{ kind: 'admin' }, 'The site admin'],
  ] as const)('shows %j as %s', (by, words) => {
    expect(actorWords(by)).toBe(words)
  })
})

describe('memberWords', () => {
  it.each([
    [{ kind: 'member', you: true }, 'you'],
    [{ kind: 'member', name: 'Ivy L.' }, 'Ivy L.'],
    [{ kind: 'member', email: 'ivy@example.com' }, 'ivy@example.com'],
    [{ kind: 'member' }, 'a member'],
    [{ kind: 'former' }, 'a former member'],
    [{ kind: 'admin' }, 'the site admin'],
  ] as const)('shows %j as %s within a sentence', (member, words) => {
    expect(memberWords(member)).toBe(words)
  })
})

describe('formatWhen', () => {
  it('gives the date and time in the time zone asked for', () => {
    expect(formatWhen('2026-12-30T10:05:00.000Z', 'UTC')).toBe('Dec 30, 2026, 10:05 AM')
    expect(formatWhen('2026-12-30T10:05:00.000Z', 'America/Chicago')).toBe('Dec 30, 2026, 4:05 AM')
  })
})

describe('entrySummary of an edit', () => {
  it('names the person edited, linking to them', () => {
    const parts = entrySummary(edit([record('person', IVY, 'update')]), GRAPH)
    expect(summaryText(parts)).toBe('Edited Ivy Larkspur')
    expect(parts).toContainEqual({ personId: IVY, name: 'Ivy Larkspur' })
  })

  it('names up to three people, then counts the others', () => {
    expect(text(edit([record('person', IVY, 'update'), record('person', ROWAN, 'update')]))).toBe(
      'Edited Ivy Larkspur and Rowan Larkspur',
    )
    expect(
      text(
        edit([
          record('person', IVY, 'update'),
          record('person', ROWAN, 'update'),
          record('person', WREN, 'update'),
          record('person', FERN, 'update'),
          record('person', GONE, 'update'),
        ]),
      ),
    ).toBe('Edited Ivy Larkspur, Rowan Larkspur, Wren Larkspur and 2 others')
  })

  it('says how a person added is related, from the family changed with them', () => {
    expect(text(edit([record('person', WREN, 'create'), record('family', FAMILY, 'update')]))).toBe(
      'Added Wren Larkspur as a child of Ivy Larkspur and Rowan Larkspur',
    )
    expect(
      text(edit([record('person', ROWAN, 'create'), record('family', FAMILY, 'update')])),
    ).toBe('Added Rowan Larkspur as a parent of Wren Larkspur')
  })

  it('says a partner added is a partner when the family has no children', () => {
    const graph: TreeGraph = {
      ...GRAPH,
      families: [{ id: FAMILY, partners: [IVY, ROWAN], children: [] }],
    }
    const entry = edit([record('person', ROWAN, 'create'), record('family', FAMILY, 'create')])
    expect(summaryText(entrySummary(entry, graph))).toBe(
      'Added Rowan Larkspur as a partner of Ivy Larkspur',
    )
  })

  it('says only "Added" when it cannot tell how they are related', () => {
    expect(text(edit([record('person', IVY, 'create')]))).toBe('Added Ivy Larkspur')
  })

  it('counts people deleted, whose names have gone with them', () => {
    expect(text(edit([record('person', GONE, 'delete'), record('family', FAMILY, 'update')]))).toBe(
      'Deleted a person',
    )
    expect(text(edit([record('person', GONE, 'delete'), record('person', id(8), 'delete')]))).toBe(
      'Deleted 2 people',
    )
  })

  it('names the partners of a family changed on its own', () => {
    expect(text(edit([record('family', FAMILY, 'update')]))).toBe(
      'Changed the family of Ivy Larkspur and Rowan Larkspur',
    )
    expect(text(edit([record('family', id(102), 'delete')]))).toBe('Changed a family')
    expect(
      text(edit([record('family', FAMILY, 'update'), record('family', id(102), 'update')])),
    ).toBe('Changed 2 families')
  })

  it('says what happened to sources', () => {
    expect(text(edit([record('source', SOURCE, 'create')]))).toBe('Added a source')
    expect(text(edit([record('source', SOURCE, 'update')]))).toBe('Edited a source')
    expect(text(edit([record('source', SOURCE, 'delete')]))).toBe('Deleted a source')
  })

  it('says when a photo or document was added, edited or deleted (#233)', () => {
    const PHOTO = id(301)
    const added = record('media', PHOTO, 'create')
    expect(text(edit([added]))).toBe('Added a photo or document')
    expect(text(edit([record('media', PHOTO, 'update')]))).toBe('Edited a photo or document')
    expect(text(edit([record('media', PHOTO, 'delete')]))).toBe('Deleted a photo or document')
    expect(text(edit([added, record('media', id(302), 'create')]))).toBe(
      'Added 2 photos or documents',
    )
  })

  it('shows someone with no name recorded, and someone who has since gone, without a link', () => {
    const parts = entrySummary(
      edit([record('person', FERN, 'update'), record('person', GONE, 'update')]),
      GRAPH,
    )
    expect(summaryText(parts)).toBe(
      'Edited someone with no name recorded and someone no longer in the tree',
    )
    expect(parts).toContainEqual({ personId: FERN, name: 'someone with no name recorded' })
    expect(parts.filter((part) => typeof part !== 'string')).toHaveLength(1)
  })
})

describe('entrySummary of other changes', () => {
  const counts = { people: 1234, families: 1, sources: 12 }

  it.each<[object, string]>([
    [{ kind: 'home_person', personId: IVY }, 'Set the home person to Ivy Larkspur'],
    [{ kind: 'home_person' }, 'Cleared the home person'],
    [{ kind: 'rename' }, 'Renamed the tree'],
    [
      { kind: 'member_invited', member: { kind: 'member', name: 'Fern L.' }, role: 'viewer' },
      'Invited Fern L. as a viewer',
    ],
    [
      { kind: 'member_invited', member: { kind: 'member', you: true }, role: 'editor' },
      'Invited you as an editor',
    ],
    [
      { kind: 'member_role', member: { kind: 'former' }, role: 'owner' },
      'Made a former member an owner',
    ],
    [{ kind: 'member_removed', member: { kind: 'member' } }, 'Removed a member from the tree'],
    [{ kind: 'member_left' }, 'Left the tree'],
    [
      { kind: 'import', importId: ENTRY, outcome: 'done', counts },
      'Imported 1,234 people, 1 family and 12 sources',
    ],
    [
      { kind: 'import', importId: ENTRY, outcome: 'failed', failure: 'unreadable_file' },
      'Tried to import a file, which failed',
    ],
    [
      {
        kind: 'import',
        importId: ENTRY,
        outcome: 'done',
        counts,
        changed: { ...counts, people: 2 },
      },
      'Merged a file into the tree: added 1,234 people, 1 family and 12 sources; changed 2 people, 1 family and 12 sources',
    ],
    [
      { kind: 'import', importId: ENTRY, outcome: 'started' },
      'Started merging a file into the tree',
    ],
    [
      { kind: 'clear', clearId: ENTRY, outcome: 'done', counts },
      'Cleared the tree of 1,234 people, 1 family and 12 sources',
    ],
    [
      { kind: 'clear', clearId: ENTRY, outcome: 'failed', failure: 'timed_out' },
      'Tried to clear the tree, which failed',
    ],
    [
      { kind: 'clear', clearId: ENTRY, outcome: 'failed', failure: 'timed_out', deletesTree: true },
      'Tried to delete the tree, which failed',
    ],
    [{ kind: 'download' }, 'Downloaded the tree'],
    [{ kind: 'cloned' }, 'Cloned the tree'],
    [{ kind: 'copied_from_tree' }, 'Copied from another tree'],
  ])('summarises %j', (fields, words) => {
    expect(text({ ...base, ...fields } as HistoryEntry)).toBe(words)
  })

  it('links the home person, unless they have since gone', () => {
    const set = entrySummary({ ...base, kind: 'home_person', personId: IVY }, GRAPH)
    expect(set).toContainEqual({ personId: IVY, name: 'Ivy Larkspur' })
    const gone = entrySummary({ ...base, kind: 'home_person', personId: GONE }, GRAPH)
    expect(summaryText(gone)).toBe('Set the home person to someone no longer in the tree')
  })
})

// Undo and restore (#198).

describe('an edit that put something back', () => {
  const undo = (records: HistoryRecord[]) =>
    text({ ...edit(records), about: { kind: 'undo', entryId: ENTRY } } as HistoryEntry)

  it('says it undid a change, to the people, family or source it put back', () => {
    expect(undo([record('person', IVY, 'create'), record('family', FAMILY, 'update')])).toBe(
      'Undid a change to Ivy Larkspur',
    )
    expect(undo([record('family', FAMILY, 'update')])).toBe(
      'Undid a change to the family of Ivy Larkspur and Rowan Larkspur',
    )
    expect(undo([record('source', SOURCE, 'update')])).toBe('Undid a change to a source')
    expect(undo([record('media', id(301), 'delete')])).toBe('Undid adding a photo or document')
  })

  it('says when undoing took someone out of the tree', () => {
    expect(undo([record('person', GONE, 'delete')])).toBe('Undid adding a person')
    expect(undo([record('person', GONE, 'delete'), record('person', id(8), 'delete')])).toBe(
      'Undid adding 2 people',
    )
  })

  it('says whose earlier version was restored, linking to them', () => {
    const parts = entrySummary(
      {
        ...edit([record('person', IVY, 'update')]),
        about: { kind: 'restore', entryId: ENTRY, type: 'person', id: IVY },
      } as HistoryEntry,
      GRAPH,
    )
    expect(summaryText(parts)).toBe('Restored an earlier version of Ivy Larkspur')
    expect(parts).toContainEqual({ personId: IVY, name: 'Ivy Larkspur' })
  })
})

// Photos and documents (#243). An entry says what happened to each, by ID and format.

describe('an edit that changed photos or documents', () => {
  const [PHOTO, OTHER, DEED] = [id(301), id(302), id(303)]
  const said = (
    change: HistoryMedia['change'],
    mediaId = PHOTO,
    format: HistoryMedia['format'] = 'jpeg',
  ): HistoryMedia => ({ id: mediaId, change, fileId: mediaId, format })
  const ivy = record('person', IVY, 'update')
  const entry = (records: HistoryRecord[], media: HistoryMedia[], about?: 'undo') =>
    ({
      ...edit(records),
      media,
      ...(about && { about: { kind: 'undo', entryId: ENTRY } }),
    }) as HistoryEntry

  it('says what was added and to whom, linking to them', () => {
    const added = entry([record('media', PHOTO, 'create'), ivy], [said('added')])
    expect(text(added)).toBe('Added a photo to Ivy Larkspur')
    expect(entrySummary(added, GRAPH)).toContainEqual({ personId: IVY, name: 'Ivy Larkspur' })
    expect(text(entry([], [said('added')]))).toBe('Added a photo')
  })

  it('counts photos and documents apart', () => {
    const three = [said('added'), said('added', OTHER, 'png'), said('added', DEED, 'pdf')]
    expect(text(entry([ivy], three))).toBe('Added 2 photos and 1 document to Ivy Larkspur')
    expect(text(entry([ivy], three.slice(2)))).toBe('Added a document to Ivy Larkspur')
  })

  it('says what was edited or deleted, whoever it was linked to', () => {
    expect(text(entry([record('media', PHOTO, 'update')], [said('edited')]))).toBe('Edited a photo')
    expect(text(entry([record('media', PHOTO, 'delete'), ivy], [said('deleted')]))).toBe(
      'Deleted a photo',
    )
  })

  it('says what was linked and unlinked: people first, then a family, then a source', () => {
    const family = record('family', FAMILY, 'update')
    const source = record('source', SOURCE, 'update')
    expect(text(entry([ivy, family, source], [said('linked')]))).toBe(
      'Linked a photo to Ivy Larkspur',
    )
    expect(text(entry([family, source], [said('linked')]))).toBe(
      'Linked a photo to the family of Ivy Larkspur and Rowan Larkspur',
    )
    expect(text(entry([source], [said('unlinked', DEED, 'pdf')]))).toBe(
      'Unlinked a document from a source',
    )
    expect(text(entry([ivy], [said('unlinked')]))).toBe('Unlinked a photo from Ivy Larkspur')
    const moved = [said('linked'), said('unlinked')]
    expect(text(entry([ivy, record('person', ROWAN, 'update')], moved))).toBe(
      'Changed the links of a photo',
    )
  })

  it('still leads with a person added or deleted', () => {
    expect(text(entry([record('person', WREN, 'create')], [said('added')]))).toBe(
      'Added Wren Larkspur',
    )
    expect(text(entry([record('person', GONE, 'delete')], [said('deleted')]))).toBe(
      'Deleted a person',
    )
  })

  it('says what was undone', () => {
    const words = (change: HistoryMedia['change'], ...records: HistoryRecord[]) =>
      text(entry(records, [said(change)], 'undo'))
    expect(words('added', record('media', PHOTO, 'create'), ivy)).toBe('Undid deleting a photo')
    expect(words('deleted', record('media', PHOTO, 'delete'), ivy)).toBe('Undid adding a photo')
    expect(words('edited', record('media', PHOTO, 'update'))).toBe('Undid a change to a photo')
    expect(words('linked', ivy)).toBe('Undid unlinking a photo from Ivy Larkspur')
    expect(words('unlinked', ivy)).toBe('Undid linking a photo to Ivy Larkspur')
  })

  it('says as much as it can of changes made before entries said so', () => {
    expect(text(edit([record('media', PHOTO, 'create'), ivy]))).toBe(
      'Added a photo or document to Ivy Larkspur',
    )
    expect(text(edit([record('media', PHOTO, 'delete'), ivy]))).toBe('Deleted a photo or document')
  })
})

// Removing one record's history (#211).

describe('two people merged (#201)', () => {
  const merge = (kept: string): HistoryEntry => ({
    ...base,
    kind: 'edit',
    treeVersion: 5,
    records: [record('person', kept, 'update'), record('person', GONE, 'delete')],
    about: { kind: 'merge', kept, merged: GONE },
  })

  it('names the person kept, linking to them', () => {
    expect(text(merge(IVY))).toBe('Merged two records of Ivy Larkspur')
    expect(entrySummary(merge(IVY), GRAPH)).toContainEqual({ personId: IVY, name: 'Ivy Larkspur' })
  })

  it('says so when the person kept has since gone', () => {
    expect(text(merge(id(8)))).toBe('Merged two records of someone no longer in the tree')
  })
})

describe("a record's history removed", () => {
  it.each([
    ['person', IVY, 'Removed the history of Ivy Larkspur'],
    ['person', GONE, 'Removed the history of someone no longer in the tree'],
    ['family', FAMILY, 'Removed the history of a family'],
    ['source', SOURCE, 'Removed the history of a source'],
  ] as const)('says whose, for a %s', (type, recordId, words) => {
    const entry = { ...base, kind: 'history_removed', record: { type, id: recordId } }
    expect(text(entry as HistoryEntry)).toBe(words)
  })
})
