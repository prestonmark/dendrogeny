import { beforeAll, describe, expect, it } from 'vitest'
import { parseDate } from './dates.ts'
import {
  book,
  couple,
  namedTree,
  retyped,
  someone,
  type Facts,
  type Records,
} from './duplicates.test-data.ts'
import { importProposalSchema } from './imports.ts'
import {
  MATCHES_PER_PERSON,
  planImport,
  proposeImport,
  type ImportFile,
  type ImportPlan,
  type TreeRecords,
} from './merged-import.ts'
import { familySchema, type Family, type Person, type RawGedcom, type Source } from './records.ts'

// Importing a file into a tree with data (ADR 0014, #202). Made-up people only. The tree's
// records have IDs starting with 1, and the file's with 2.

const treeId = (n: number) => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`
const fileId = (n: number) => `22222222-2222-4222-8222-${String(n).padStart(12, '0')}`
const madeId = (n: number) => `33333333-3333-4333-8333-${String(n).padStart(12, '0')}`

const ADA = treeId(1)
const HUGH = treeId(2)
const LUCY = treeId(3)
const ADA_2 = fileId(1)
const HUGH_2 = fileId(2)
const LUCY_2 = fileId(3)
const TOM_2 = fileId(4)
const UNION = treeId(101)
const UNION_2 = fileId(101)

const uid = (id: string): RawGedcom => ({
  tag: '_UID',
  value: id.replaceAll('-', '').toUpperCase(),
  children: [],
})
const raw = (tag: string, rest: Partial<RawGedcom> = {}): RawGedcom => ({
  tag,
  children: [],
  ...rest,
})

const tree = (records: Partial<TreeRecords> = {}): TreeRecords => ({
  people: [],
  families: [],
  sources: [],
  raw: [],
  ...records,
})
/** A file whose records all have IDs of their own, unless `madeIds` says otherwise. */
const file = (records: Partial<ImportFile> = {}): ImportFile => ({
  ...tree(),
  madeIds: new Set(),
  ...records,
})
const person = (id: string, name: string, facts: Facts = {}, rest: Partial<Person> = {}) => ({
  ...someone(id, name, facts),
  ...rest,
})

/** Accepts pairs of the file's and the tree's people, and checks nothing given is changed. */
function plan(from: ImportFile, into: TreeRecords, accept: [string, string][] = []): ImportPlan {
  const before = JSON.stringify([from, into])
  let made = 0
  const result = planImport({
    file: from,
    tree: into,
    accept: accept.map(([a, b]) => ({ file: a, person: b })),
    newId: () => madeId(++made),
  })
  expect(JSON.stringify([from, into])).toBe(before)
  return result
}

const nothing = { people: [], families: [], sources: [] }

/** The tree as it will be once the plan is written. */
function after(into: TreeRecords, { creates, updates }: ImportPlan) {
  const apply = <T extends { id: string }>(was: T[], changed: T[], added: T[]) => [
    ...was.map((record) => changed.find(({ id }) => id === record.id) ?? record),
    ...added,
  ]
  return {
    people: apply(into.people, updates.people, creates.people),
    families: apply(into.families, updates.families, creates.families),
    sources: apply(into.sources, updates.sources, creates.sources),
  }
}

/** Two parents and a daughter, as the tree has them. */
const household = () =>
  tree({
    people: [
      person(ADA, 'Ada /Fern/', { sex: 'female', born: '3 JUN 1850' }),
      person(HUGH, 'Hugh /Larch/', { sex: 'male', born: '1848' }),
      person(LUCY, 'Lucy /Larch/', { sex: 'female', born: '9 JUN 1875' }),
    ],
    families: [couple(UNION, [HUGH, ADA], LUCY)],
  })
/** The same three people in a file. */
const sameHousehold = () =>
  file({
    people: [
      person(ADA_2, 'Ada /Fern/', { sex: 'female', born: '3 JUN 1850' }),
      person(HUGH_2, 'Hugh /Larch/', { sex: 'male', born: '1848' }),
      person(LUCY_2, 'Lucy /Larch/', { sex: 'female', born: '9 JUN 1875' }),
    ],
    families: [couple(UNION_2, [HUGH_2, ADA_2], LUCY_2)],
  })
const EVERYONE: [string, string][] = [
  [ADA_2, ADA],
  [HUGH_2, HUGH],
  [LUCY_2, LUCY],
]

describe('proposeImport', () => {
  it('lists each match with its band, score and reasons, best first', () => {
    const { matches } = proposeImport(sameHousehold(), household())
    expect(matches.map(({ file: a, person: b }) => [a, b]).sort()).toEqual([...EVERYONE].sort())
    expect(matches.find((match) => match.file === ADA_2)).toMatchObject({
      band: 'sure',
      reasons: expect.arrayContaining(['same_name', 'same_birth_date']) as string[],
      differs: [],
    })
    const scores = matches.map(({ score }) => score)
    expect(scores).toEqual([...scores].sort((a, b) => b - a))
  })

  it('counts people by their best match, and those with none as new', () => {
    const from = sameHousehold()
    from.people.push(person(TOM_2, 'Tom /Larch/', { sex: 'male', born: '1879' }))
    from.sources.push(book(fileId(201), 'Marrowshire Register'), book(fileId(202), 'New Census'))
    const into = household()
    into.sources.push(book(treeId(201), 'Marrowshire Register'))

    const { counts, matches } = proposeImport(from, into)
    const { sure, likely, possible } = counts.people
    expect(sure + likely + possible).toBe(3)
    expect(counts.people.new).toBe(1)
    expect(matches.some((match) => match.file === TOM_2)).toBe(false)
    expect(counts.families).toBe(1)
    expect(counts.sources).toEqual({ matched: 1, new: 1 })
  })

  it('names the facts that differ, and counts the people who have any', () => {
    const into = household()
    into.people[0] = person(ADA, 'Ada /Fern/', { sex: 'female', born: '3 JUN 1850', died: '1901' })
    const from = sameHousehold()
    // The same permanent ID, so they match whatever else differs.
    from.people[0] = person(ADA, 'Ada /Fern/', { sex: 'female', born: '1861', died: '1902' })
    from.families = []

    const { matches, counts } = proposeImport(from, into)
    expect(matches.find((match) => match.person === ADA)?.differs).toEqual(['birth', 'death'])
    expect(counts.differing).toBe(1)
  })

  it(`gives at most ${String(MATCHES_PER_PERSON)} matches for one person, the best ones`, () => {
    const into = tree({
      people: Array.from({ length: 9 }, (_, n) =>
        person(treeId(n + 1), 'Ada /Fern/', { sex: 'female', born: String(1850 + (n % 3)) }),
      ),
    })
    const from = file({ people: [person(ADA_2, 'Ada /Fern/', { sex: 'female', born: '1850' })] })
    const { matches } = proposeImport(from, into)
    expect(matches).toHaveLength(MATCHES_PER_PERSON)
    expect(
      matches
        .slice(0, 3)
        .map((match) => match.person)
        .sort(),
    ).toEqual([treeId(1), treeId(4), treeId(7)])
  })

  it('holds what the review page shows: everyone in the file in brief, and matches in full', () => {
    const from = sameHousehold()
    from.people.push(person(TOM_2, 'Tom /Larch/', { sex: 'male', born: '1879' }))
    from.people[0] = { ...(from.people[0] as Person), raw: [raw('_MILT', { value: 'Made up' })] }
    const proposal = proposeImport(from, household())

    expect(proposal.file.people).toHaveLength(4)
    expect(proposal.file.people.find(({ id }) => id === TOM_2)).toMatchObject({
      name: 'Tom Larch',
      birth: { year: 1879 },
    })
    expect(proposal.file.families).toEqual([
      { id: UNION_2, partners: [HUGH_2, ADA_2], children: [{ personId: LUCY_2 }] },
    ])
    expect(proposal.details.file.map(({ id }) => id).sort()).toEqual([ADA_2, HUGH_2, LUCY_2])
    expect(proposal.details.tree.map(({ id }) => id).sort()).toEqual([ADA, HUGH, LUCY])
    // Raw GEDCOM isn't shown, and can be most of a file.
    expect(JSON.stringify(proposal.details)).not.toContain('_MILT')
    expect(() => importProposalSchema.parse(proposal)).not.toThrow()
  })
})

describe('planImport: people', () => {
  it('writes nothing for a file that says what the tree does', () => {
    // As a download would be: the same IDs.
    const into = household()
    const from = file({ ...household() })
    const result = plan(
      from,
      into,
      into.people.map(({ id }): [string, string] => [id, id]),
    )
    expect(result.creates).toEqual(nothing)
    expect(result.updates).toEqual(nothing)
    expect(result.raw).toEqual([])
    expect(result.merge).toEqual({
      matched: 3,
      added: { people: 0, families: 0, sources: 0 },
      changed: { people: 0, families: 0, sources: 0 },
      conflicts: [],
      conflictCount: 0,
    })
  })

  it('adds what the file adds to a matched person, at the version it was read', () => {
    const into = household()
    into.people[0] = { ...(into.people[0] as Person), version: 6 }
    const from = sameHousehold()
    from.people[0] = person(ADA_2, 'Ada /Fern/', {
      sex: 'female',
      born: '3 JUN 1850',
      died: '1901',
      diedAt: 'Applecross',
    })
    from.madeIds = new Set([ADA_2, HUGH_2, LUCY_2, UNION_2])

    const { updates, creates, merge } = plan(from, into, EVERYONE)
    expect(creates).toEqual(nothing)
    expect(updates.people).toEqual([
      {
        ...into.people[0],
        version: 6,
        events: [
          ...(into.people[0].events ?? []),
          { type: 'death', date: parseDate('1901').date, place: { name: 'Applecross' } },
        ],
      },
    ])
    expect(merge.changed).toEqual({ people: 1, families: 0, sources: 0 })
  })

  it("keeps the tree's fact where they differ, and lists it", () => {
    const into = household()
    const from = sameHousehold()
    from.people[0] = person(ADA_2, 'Ada /Fern/', { sex: 'male', born: '3 JUL 1851' })
    const { merge, updates } = plan(from, into, EVERYONE)
    expect(merge.conflicts).toEqual([
      { personId: ADA, fact: 'sex' },
      { personId: ADA, fact: 'birth' },
    ])
    expect(merge.conflictCount).toBe(2)
    const ada = updates.people.find(({ id }) => id === ADA)
    expect(ada?.sex).toBe('female')
    expect(ada?.events).toEqual(into.people[0]?.events)
  })

  it("keeps a matched person's own ID from the file, so the file matches next time", () => {
    const { updates } = plan(sameHousehold(), household(), EVERYONE)
    expect(updates.people.find(({ id }) => id === ADA)?.raw).toEqual([uid(ADA_2)])
  })

  it("doesn't keep an ID that was only made while reading the file", () => {
    const from = sameHousehold()
    from.madeIds = new Set([ADA_2, HUGH_2, LUCY_2, UNION_2])
    expect(plan(from, household(), EVERYONE).updates).toEqual(nothing)
  })

  it('adds everyone whose match was not accepted as a new person', () => {
    const from = sameHousehold()
    const { creates, updates, merge } = plan(from, household())
    expect(creates.people).toEqual(from.people.map((each) => ({ ...each, version: 1 })))
    expect(creates.families).toHaveLength(1)
    expect(updates).toEqual(nothing)
    expect(merge).toMatchObject({ matched: 0, added: { people: 3, families: 1, sources: 0 } })
  })

  it('gives a new person another ID when the tree has theirs already', () => {
    const into = household()
    into.people[1] = { ...(into.people[1] as Person), raw: [uid(HUGH_2)] }
    // The same permanent IDs, but the owner says they aren't the same people.
    const from = file({
      people: [person(ADA, 'Ada /Fern/'), person(HUGH_2, 'Hugh /Larch/')],
      families: [couple(UNION_2, [HUGH_2, ADA])],
    })
    const { creates, updates } = plan(from, into)
    const ids = creates.people.map(({ id }) => id)
    expect(ids.sort()).toEqual([madeId(1), madeId(2)])
    expect([...(creates.families[0]?.partners ?? [])].sort()).toEqual([madeId(1), madeId(2)])
    expect(updates).toEqual(nothing)
  })
})

describe('planImport: families', () => {
  it("adds a new child to the tree's family of the same couple", () => {
    const from = sameHousehold()
    from.people.push(person(TOM_2, 'Tom /Larch/'))
    from.families = [couple(UNION_2, [HUGH_2, ADA_2], LUCY_2, TOM_2)]
    const { creates, updates, merge } = plan(from, household(), EVERYONE)
    expect(creates.people.map(({ id }) => id)).toEqual([TOM_2])
    expect(creates.families).toEqual([])
    expect(updates.families).toHaveLength(1)
    expect(updates.families[0]).toMatchObject({
      id: UNION,
      partners: [HUGH, ADA],
      children: [{ personId: LUCY }, { personId: TOM_2 }],
    })
    expect(merge).toMatchObject({
      matched: 3,
      added: { people: 1, families: 0 },
      changed: { families: 1 },
    })
  })

  it('links a new family to the people the tree has', () => {
    // Lucy marries Tom, whom the tree lacks, and has a stepson there.
    const SAM_2 = fileId(5)
    const from = file({
      people: [
        person(LUCY_2, 'Lucy /Larch/', { sex: 'female', born: '9 JUN 1875' }),
        person(TOM_2, 'Tom /Moss/'),
        person(SAM_2, 'Sam /Moss/'),
      ],
      families: [
        {
          ...couple(UNION_2, [TOM_2, LUCY_2]),
          children: [{ personId: SAM_2, relationships: { [LUCY_2]: 'step' } }],
        },
      ],
    })
    const { creates, updates } = plan(from, household(), [[LUCY_2, LUCY]])
    expect(creates.families).toEqual([
      {
        id: UNION_2,
        partners: [TOM_2, LUCY],
        children: [{ personId: SAM_2, relationships: { [LUCY]: 'step' } }],
        version: 1,
      },
    ])
    expect(updates.families).toEqual([])
  })

  it('fills in a missing parent when the two families share a child', () => {
    const into = household()
    into.families = [couple(UNION, [HUGH], LUCY)]
    into.people = into.people.filter(({ id }) => id !== ADA)
    const { updates, creates } = plan(sameHousehold(), into, [
      [HUGH_2, HUGH],
      [LUCY_2, LUCY],
    ])
    expect(creates.people.map(({ id }) => id)).toEqual([ADA_2])
    expect(updates.families[0]?.partners).toEqual([HUGH, ADA_2])
    expect(creates.families).toEqual([])
  })

  it('never gives a family three parents, even one with the same permanent ID', () => {
    const into = household()
    const from = file({ ...household() })
    // Hugh isn't accepted, so the file's couple is Ada and someone new.
    const result = plan(from, into, [
      [ADA, ADA],
      [LUCY, LUCY],
    ])
    expect(result.updates.families).toEqual([])
    expect(result.creates.families).toHaveLength(1)
    const [family] = result.creates.families
    expect(family?.id).not.toBe(UNION)
    expect(family?.partners).toHaveLength(2)
    expect(family?.partners).toContain(ADA)
    expect(family?.partners).not.toContain(HUGH)
  })

  it('keeps both sets of parents when they differ, and lists the child', () => {
    const from = sameHousehold()
    const { creates, updates, merge } = plan(from, household(), [
      [ADA_2, ADA],
      [LUCY_2, LUCY],
    ])
    expect(updates.families).toEqual([])
    expect(creates.families[0]).toMatchObject({
      partners: [HUGH_2, ADA],
      children: [{ personId: LUCY }],
    })
    expect(merge.conflicts).toEqual([{ personId: LUCY, fact: 'parents' }])
  })

  it('leaves out a link that would make someone their own ancestor, and lists it', () => {
    // The file has Lucy as Ada's mother.
    const from = file({
      people: [
        person(ADA_2, 'Ada /Fern/', { sex: 'female' }),
        person(LUCY_2, 'Lucy /Larch/', { sex: 'female' }),
        person(TOM_2, 'Tom /Fern/'),
      ],
      families: [couple(UNION_2, [LUCY_2], ADA_2, TOM_2)],
    })
    const { creates, merge } = plan(from, household(), [
      [ADA_2, ADA],
      [LUCY_2, LUCY],
    ])
    expect(creates.families).toEqual([
      { id: UNION_2, partners: [LUCY], children: [{ personId: TOM_2 }], version: 1 },
    ])
    expect(merge.conflicts).toEqual([{ personId: ADA, fact: 'parents' }])
  })

  it('leaves out a loop made by several matches together', () => {
    // In the tree Hugh is Lucy's father. The file has Lucy, then Tom, then Hugh.
    const from = file({
      people: [
        person(LUCY_2, 'Lucy /Larch/'),
        person(TOM_2, 'Tom /Moss/'),
        person(HUGH_2, 'Hugh /Larch/'),
      ],
      families: [couple(fileId(102), [LUCY_2], TOM_2), couple(fileId(103), [TOM_2], HUGH_2)],
    })
    const into = household()
    const result = plan(from, into, [
      [LUCY_2, LUCY],
      [HUGH_2, HUGH],
    ])
    const { families } = after(into, result)
    const parents = new Map<string, string[]>()
    for (const { partners, children } of families) {
      for (const { personId } of children) {
        parents.set(personId, [...(parents.get(personId) ?? []), ...partners])
      }
    }
    const reached = new Set<string>()
    const pending = [...(parents.get(HUGH) ?? [])]
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      if (reached.has(next)) continue
      reached.add(next)
      pending.push(...(parents.get(next) ?? []))
    }
    expect(reached.has(HUGH)).toBe(false)
    expect(result.merge.conflictCount).toBe(1)
  })
})

describe('planImport: sources', () => {
  const REGISTER = treeId(201)
  const REGISTER_2 = fileId(201)
  const citing = (id: string, sourceId: string, page: string): Person => ({
    ...person(id, 'Ada /Fern/', { sex: 'female', born: '3 JUN 1850' }),
    citations: [{ sourceId, page }],
  })

  it("points citations at the tree's source, and doesn't repeat one it has", () => {
    const into = household()
    into.sources = [book(REGISTER, 'Marrowshire Register')]
    into.people[0] = citing(ADA, REGISTER, 'p. 4')
    const from = file({
      people: [
        {
          ...citing(ADA_2, REGISTER_2, 'p. 4'),
          citations: [
            { sourceId: REGISTER_2, page: 'p. 4' },
            { sourceId: REGISTER_2, page: 'p. 9' },
          ],
        },
      ],
      sources: [book(REGISTER_2, 'Marrowshire register')],
      madeIds: new Set([ADA_2, REGISTER_2]),
    })
    const { updates, creates } = plan(from, into, [[ADA_2, ADA]])
    expect(creates.sources).toEqual([])
    expect(updates.people[0]?.citations).toEqual([
      { sourceId: REGISTER, page: 'p. 4' },
      { sourceId: REGISTER, page: 'p. 9' },
    ])
  })

  it("follows citations everywhere they're kept, and adds sources the tree lacks", () => {
    const into = household()
    into.sources = [book(REGISTER, 'Marrowshire Register')]
    const cites = [{ sourceId: REGISTER_2 }, { sourceId: fileId(202) }]
    const from = file({
      people: [
        {
          ...person(TOM_2, 'Tom /Moss/'),
          names: [{ given: 'Tom', surname: 'Moss', citations: cites }],
          events: [{ type: 'birth', citations: cites }],
          attributes: [{ type: 'occupation', value: 'Cooper', citations: cites }],
          citations: cites,
        },
      ],
      families: [
        {
          ...couple(UNION_2, [TOM_2]),
          events: [{ type: 'marriage', citations: cites }],
          citations: cites,
        },
      ],
      sources: [book(REGISTER_2, 'Marrowshire Register'), book(fileId(202), 'New Census')],
    })
    const { creates } = plan(from, into)
    expect(creates.sources.map(({ id }) => id)).toEqual([fileId(202)])
    const text = JSON.stringify(creates)
    expect(text).not.toContain(REGISTER_2)
    expect(text.split(REGISTER)).toHaveLength(7)
  })

  it('fills in what a matched source lacks, and keeps what it has', () => {
    const into = tree({
      sources: [{ ...book(REGISTER, 'Marrowshire Register'), abbreviation: 'MR', version: 3 }],
    })
    const theirs: Source = {
      ...book(REGISTER_2, 'Marrowshire Register'),
      abbreviation: 'Marrow. Reg.',
      text: 'A made-up transcript',
      notes: ['Checked twice'],
    }
    const from = file({ sources: [theirs], madeIds: new Set([REGISTER_2]) })
    expect(plan(from, into).updates.sources).toEqual([
      {
        ...into.sources[0],
        abbreviation: 'MR',
        text: 'A made-up transcript',
        notes: ['Checked twice'],
        version: 3,
      },
    ])
  })
})

describe('planImport: GEDCOM IDs and records kept raw', () => {
  const withId = (record: Person, gedcomId: string): Person => ({ ...record, gedcomId })
  const godparent = (pointer: string) => raw('ASSO', { pointer, children: [raw('RELA')] })

  it('renumbers GEDCOM IDs the tree uses, and the links to them', () => {
    const into = tree({ people: [withId(person(ADA, 'Ada /Fern/'), 'I1')] })
    const from = file({
      people: [
        withId(person(TOM_2, 'Tom /Moss/'), 'I1'),
        { ...withId(person(HUGH_2, 'Hugh /Larch/'), 'I2'), raw: [godparent('I1')] },
      ],
    })
    const { creates } = plan(from, into)
    const [tom, hugh] = creates.people
    expect(hugh?.gedcomId).toBe('I2')
    expect(tom?.gedcomId).toBeDefined()
    expect(['I1', 'I2']).not.toContain(tom?.gedcomId)
    expect(hugh?.raw?.[0]?.pointer).toBe(tom?.gedcomId)
  })

  it("points links to a matched person at the tree's GEDCOM ID for them", () => {
    const into = tree({
      people: [withId(person(ADA, 'Ada /Fern/'), 'I7'), person(HUGH, 'Hugh /Larch/')],
    })
    const from = file({
      people: [
        withId(person(ADA_2, 'Ada /Fern/'), 'I1'),
        withId(person(HUGH_2, 'Hugh /Larch/'), 'I2'),
        {
          ...withId(person(TOM_2, 'Tom /Moss/'), 'I3'),
          raw: [godparent('I1'), godparent('I2')],
        },
      ],
      madeIds: new Set([ADA_2, HUGH_2, TOM_2]),
    })
    const { creates, updates } = plan(from, into, [
      [ADA_2, ADA],
      [HUGH_2, HUGH],
    ])
    expect(creates.people[0]?.raw?.map(({ pointer }) => pointer)).toEqual(['I7', 'I2'])
    // Hugh was added in the app, so he had no GEDCOM ID for the link to use.
    expect(updates.people).toEqual([{ ...into.people[1], gedcomId: 'I2' }])
  })

  it("leaves a matched person's photos and main photo as they are (#240)", () => {
    const photos = {
      media: [treeId(301)],
      mainPhoto: { fileId: treeId(302), size: 30_000, mediaId: treeId(301) },
    }
    const into = tree({ people: [person(HUGH, 'Hugh /Larch/', {}, photos)] })
    const from = file({ people: [person(HUGH_2, 'Hugh /Larch/', { born: '1850' })] })
    const { updates } = plan(from, into, [[HUGH_2, HUGH]])
    expect(updates.people).toMatchObject([{ id: HUGH, ...photos }])
  })

  it('adds records kept raw once, under a free ID, and links follow', () => {
    const photo = (xref: string, title: string) =>
      raw('OBJE', { xref, children: [raw('TITL', { value: title })] })
    const into = tree({ raw: [photo('M4', 'Made-up portrait'), photo('M1', 'Another')] })
    const from = file({
      people: [
        {
          ...person(TOM_2, 'Tom /Moss/'),
          raw: [raw('OBJE', { pointer: 'M1' }), raw('OBJE', { pointer: 'M2' })],
        },
      ],
      // The file's M1 is the tree's M4, and its M2 is new.
      raw: [photo('M1', 'Made-up portrait'), photo('M2', 'New portrait')],
    })
    const { raw: added, creates } = plan(from, into)
    expect(added).toEqual([photo('M2', 'New portrait')])
    expect(creates.people[0]?.raw?.map(({ pointer }) => pointer)).toEqual(['M4', 'M2'])
  })

  it('follows links between records kept raw, and from sources to repositories', () => {
    const archive = (xref: string, note: string) =>
      raw('REPO', {
        xref,
        children: [raw('NAME', { value: 'Marrow Archive' }), raw('NOTE', { pointer: note })],
      })
    const note = (xref: string, value: string) => raw('NOTE', { xref, value })
    const into = tree({
      raw: [note('N1', 'Another note'), note('N8', 'Open on Fridays'), archive('R8', 'N8')],
    })
    const from = file({
      sources: [
        {
          ...book(fileId(201), 'New Census'),
          repository: { gedcomId: 'R1', name: 'Marrow Archive' },
        },
      ],
      raw: [archive('R1', 'N1'), note('N1', 'Open on Fridays')],
    })
    const { raw: added, creates } = plan(from, into)
    expect(added).toEqual([])
    expect(creates.sources[0]?.repository?.gedcomId).toBe('R8')
  })

  it("leaves out a repository our own downloads make from a source's details", () => {
    const REGISTER = treeId(201)
    const into = tree({
      sources: [
        { ...book(REGISTER, 'Marrowshire Register'), repository: { name: 'Marrow Archive' } },
      ],
    })
    const from = file({
      sources: [
        {
          ...book(REGISTER, 'Marrowshire Register'),
          repository: { gedcomId: 'R1', name: 'Marrow Archive' },
        },
      ],
      raw: [raw('REPO', { xref: 'R1', children: [raw('NAME', { value: 'Marrow Archive' })] })],
    })
    const { raw: added, updates } = plan(from, into)
    expect(added).toEqual([])
    expect(updates).toEqual(nothing)
  })

  it('leaves out the submitter our own downloads make up when a tree has none', () => {
    const from = file({
      raw: [raw('SUBM', { xref: 'U1', children: [raw('NAME', { value: 'Unknown' })] })],
    })
    expect(plan(from, tree()).raw).toEqual([])
  })
})

describe('planImport: large files', () => {
  // It should take under a second; CI machines are slower and busier.
  const LIMIT_MS = 5_000
  let known: Records
  let theirs: Records

  beforeAll(() => {
    known = namedTree(10_000)
    const all = retyped(known)
    const people = all.people.slice(0, 5_000)
    const ids = new Set(people.map(({ id }) => id))
    theirs = {
      people,
      families: all.families.filter(({ partners, children }) =>
        [...partners, ...children.map(({ personId }) => personId)].every((id) => ids.has(id)),
      ),
    }
  })

  it(
    'plans 5,000 people into 10,000 in a few seconds, with sound families',
    { timeout: 60_000 },
    () => {
      const into = tree(known)
      const from = file({ ...theirs, madeIds: new Set(theirs.people.map(({ id }) => id)) })
      const start = Date.now()
      const { matches } = proposeImport(from, into)
      const accept = matches.filter(({ band }) => band === 'sure')
      let made = 0
      const result = planImport({ file: from, tree: into, accept, newId: () => madeId(++made) })
      expect(Date.now() - start).toBeLessThan(LIMIT_MS)

      expect(accept.length).toBeGreaterThan(1_000)
      const { people, families } = after(into, result)
      expect(people).toHaveLength(10_000 + 5_000 - accept.length)
      const ids = new Set(people.map(({ id }) => id))
      const problems = families.filter(
        (family: Family) =>
          !familySchema.safeParse({
            ...family,
            // Test IDs are short; only the families' own rules matter here.
            id: ADA,
            partners: family.partners.map((_, n) => treeId(n + 1)),
            children: [],
          }).success ||
          new Set(family.partners).size !== family.partners.length ||
          [...family.partners, ...family.children.map(({ personId }) => personId)].some(
            (id) => !ids.has(id),
          ),
      )
      expect(problems).toEqual([])
    },
  )
})
