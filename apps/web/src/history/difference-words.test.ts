import { parseDate, type GenealogicalDate } from '@dendrogeny/domain'
import { describe, expect, it } from 'vitest'
import {
  familyDifferenceLines,
  mediaDifferenceLines,
  personDifferenceLines,
  sourceDifferenceLines,
  type NameLookup,
} from './difference-words.ts'

// The entry page's words for each difference between two copies of a record (#197). Made-up
// people and sources only.

const id = (n: number) => `66666666-6666-4666-8666-${String(n).padStart(12, '0')}`
const IVY = id(1)
const ROWAN = id(2)
const WREN = id(3)
const GONE = id(9)
const REGISTER = id(201)
const LOST_SOURCE = id(209)
const [MILL, FAIR, DEED, LOST_PHOTO, LOST] = [id(301), id(302), id(303), id(308), id(309)]

function date(text: string): GenealogicalDate {
  const parsed = parseDate(text)
  if (parsed.warning) throw new Error(`"${text}" gave ${parsed.warning}`)
  return parsed.date
}

const lookup: NameLookup = {
  person: (personId) =>
    ({ [IVY]: 'Ivy Larkspur', [ROWAN]: 'Rowan Larkspur', [WREN]: 'Wren Larkspur' })[personId],
  source: (sourceId) => (sourceId === REGISTER ? 'Fernsby parish register' : undefined),
  media: (mediaId) =>
    (
      ({
        [MILL]: { kind: 'photo', title: 'The mill', gone: false },
        [FAIR]: { kind: 'photo', gone: false },
        [DEED]: { kind: 'document', title: 'Deed of sale', gone: true },
        [LOST_PHOTO]: { kind: 'photo', gone: true },
      }) as const
    )[mediaId],
}

describe('personDifferenceLines', () => {
  it('says how the sex changed, or what it was set to', () => {
    expect(
      personDifferenceLines([{ field: 'sex', before: 'female', after: 'unknown' }], lookup),
    ).toEqual(['Changed sex from female to unknown'])
    expect(personDifferenceLines([{ field: 'sex', after: 'male' }], lookup)).toEqual([
      'Set sex to male',
    ])
    expect(personDifferenceLines([{ field: 'sex', before: 'male' }], lookup)).toEqual([
      'Removed sex male',
    ])
  })

  it('gives names in full, with their kind', () => {
    expect(
      personDifferenceLines(
        [
          {
            field: 'names',
            change: 'added',
            after: { given: 'Ivy', surname: 'Hale', type: 'married' },
          },
          { field: 'names', change: 'removed', before: { given: 'Ivy', nickname: 'Ives' } },
          {
            field: 'names',
            change: 'changed',
            before: { given: 'Ivy', surname: 'Larkspur' },
            after: { given: 'Ivy May', surname: 'Larkspur' },
            parts: ['given'],
          },
        ],
        lookup,
      ),
    ).toEqual([
      'Added the name Ivy Hale (Married name)',
      'Removed the name Ivy “Ives”',
      'Changed the name Ivy Larkspur to Ivy May Larkspur',
    ])
  })

  it("says what changed in a name's notes or citations", () => {
    expect(
      personDifferenceLines(
        [
          {
            field: 'names',
            change: 'changed',
            before: { given: 'Ivy' },
            after: { given: 'Ivy', notes: ['Spelt Ivie in the register.'] },
            parts: ['notes'],
          },
        ],
        lookup,
      ),
    ).toEqual(['Changed the name Ivy: notes changed'])
  })

  it('gives events and facts with their date, place and value', () => {
    expect(
      personDifferenceLines(
        [
          {
            field: 'events',
            change: 'added',
            after: { type: 'death', date: date('1921'), place: { name: 'Fernsby' } },
          },
          { field: 'events', change: 'removed', before: { type: 'census', date: date('1871') } },
          { field: 'events', change: 'added', after: { type: 'custom', label: 'Apprenticeship' } },
          { field: 'attributes', change: 'added', after: { type: 'occupation', value: 'Weaver' } },
        ],
        lookup,
      ),
    ).toEqual([
      'Added Death: 1921, Fernsby',
      'Removed Census: 1871',
      'Added Apprenticeship',
      'Added Occupation: Weaver',
    ])
  })

  it('says how each part of a changed event or fact changed', () => {
    expect(
      personDifferenceLines(
        [
          {
            field: 'events',
            change: 'changed',
            before: { type: 'birth', date: date('1850'), place: { name: 'Fernsby' }, age: '0' },
            after: {
              type: 'birth',
              date: date('ABT 1850'),
              place: { name: 'Fernsby Mill' },
              cause: 'Born at home',
              citations: [{ sourceId: REGISTER }],
            },
            parts: ['date', 'place', 'cause', 'age', 'citations'],
          },
          {
            field: 'attributes',
            change: 'changed',
            before: { type: 'occupation', value: 'Weaver' },
            after: { type: 'occupation', value: 'Mill manager' },
            parts: ['value'],
          },
        ],
        lookup,
      ),
    ).toEqual([
      'Changed Birth: date from 1850 to about 1850; place from Fernsby to Fernsby Mill; cause set to Born at home; age 0 removed; citations changed',
      'Changed Occupation: value from Weaver to Mill manager',
    ])
  })

  it('quotes notes, shortening long ones', () => {
    const long = `${'The mill stood by the river. '.repeat(5)}End.`
    expect(
      personDifferenceLines(
        [
          { field: 'notes', change: 'added', after: 'Sang in the choir.' },
          { field: 'notes', change: 'removed', before: long },
          {
            field: 'notes',
            change: 'changed',
            before: 'Lived by the mill.',
            after: 'Lived by the old mill.',
            parts: [],
          },
        ],
        lookup,
      ),
    ).toEqual([
      'Added a note: “Sang in the choir.”',
      `Removed a note: “${long.slice(0, 79)}…”`,
      'Changed a note from “Lived by the mill.” to “Lived by the old mill.”',
    ])
  })

  it('names the source cited, or says it has gone', () => {
    expect(
      personDifferenceLines(
        [
          { field: 'citations', change: 'added', after: { sourceId: REGISTER, page: 'Folio 3' } },
          { field: 'citations', change: 'removed', before: { sourceId: LOST_SOURCE } },
          {
            field: 'citations',
            change: 'changed',
            before: { sourceId: REGISTER, page: 'Folio 3' },
            after: { sourceId: REGISTER, page: 'Folio 4', quality: 3 },
            parts: ['page', 'quality'],
          },
        ],
        lookup,
      ),
    ).toEqual([
      'Added a citation of Fernsby parish register, Folio 3',
      'Removed a citation of a source no longer in the tree',
      'Changed a citation of Fernsby parish register: page from Folio 3 to Folio 4; quality changed',
    ])
  })
})

describe('familyDifferenceLines', () => {
  it('names partners and children added and removed', () => {
    expect(
      familyDifferenceLines(
        [
          { field: 'partners', change: 'removed', before: ROWAN },
          { field: 'partners', change: 'added', after: GONE },
          { field: 'children', change: 'added', after: { personId: WREN } },
        ],
        lookup,
      ),
    ).toEqual([
      'Removed the partner Rowan Larkspur',
      'Added the partner someone no longer in the tree',
      'Added the child Wren Larkspur',
    ])
  })

  it("says how a child's relationship to each parent changed, a parent not given being a birth parent", () => {
    expect(
      familyDifferenceLines(
        [
          {
            field: 'children',
            change: 'changed',
            before: { personId: WREN, relationships: { [IVY]: 'step' } },
            after: { personId: WREN, relationships: { [ROWAN]: 'adopted' } },
            parts: ['relationships'],
          },
        ],
        lookup,
      ),
    ).toEqual([
      "Changed Wren Larkspur's relationship to Ivy Larkspur from step to birth",
      "Changed Wren Larkspur's relationship to Rowan Larkspur from birth to adopted",
    ])
  })

  it('gives family events, notes and citations as for people', () => {
    expect(
      familyDifferenceLines(
        [
          {
            field: 'events',
            change: 'changed',
            before: { type: 'marriage', date: date('1872') },
            after: { type: 'marriage', date: date('1873') },
            parts: ['date'],
          },
          { field: 'notes', change: 'added', after: 'Married in the chapel.' },
        ],
        lookup,
      ),
    ).toEqual([
      'Changed Marriage: date from 1872 to 1873',
      'Added a note: “Married in the chapel.”',
    ])
  })
})

describe('sourceDifferenceLines', () => {
  it('gives each field that changed, was set or was removed', () => {
    expect(
      sourceDifferenceLines(
        [
          { field: 'title', before: 'Fernsby register', after: 'Fernsby parish register' },
          { field: 'author', before: 'St Brannoc' },
          { field: 'publication', after: 'County record office' },
          { field: 'abbreviation', after: 'FPR' },
          { field: 'text', before: 'Baptisms.', after: 'Baptisms and burials.' },
          { field: 'repository', after: { name: 'County archive', callNumber: 'PR/12' } },
          { field: 'notes', change: 'removed', before: 'Transcribed.' },
        ],
        lookup,
      ),
    ).toEqual([
      'Changed title from Fernsby register to Fernsby parish register',
      'Removed author St Brannoc',
      'Set publication to County record office',
      'Set abbreviation to FPR',
      'Changed text from “Baptisms.” to “Baptisms and burials.”',
      'Set repository to County archive, PR/12',
      'Removed a note: “Transcribed.”',
    ])
  })
})

// Photos and documents (#243).

describe('photos and documents', () => {
  const change = (kind: 'added' | 'removed', mediaId: string) =>
    kind === 'added'
      ? ({ field: 'media', change: 'added', after: mediaId } as const)
      : ({ field: 'media', change: 'removed', before: mediaId } as const)

  it('names those added to a person, family or source and taken off it, by title', () => {
    expect(
      personDifferenceLines(
        [
          change('removed', DEED),
          change('removed', LOST_PHOTO),
          change('removed', LOST),
          change('added', MILL),
          change('added', FAIR),
        ],
        lookup,
      ),
    ).toEqual([
      'Removed the document “Deed of sale”',
      'Removed a photo no longer in the tree',
      'Removed a photo or document no longer in the tree',
      'Added the photo “The mill”',
      'Added a photo',
    ])
    expect(familyDifferenceLines([change('added', MILL)], lookup)).toEqual([
      'Added the photo “The mill”',
    ])
    expect(sourceDifferenceLines([change('removed', MILL)], lookup)).toEqual([
      'Removed the photo “The mill”',
    ])
  })

  it('says when the main photo was set, changed or removed', () => {
    const main = { fileId: FAIR, size: 30_000, mediaId: MILL }
    const words = (sides: { before?: typeof main; after?: typeof main }) =>
      personDifferenceLines([{ field: 'mainPhoto', ...sides }], lookup)
    expect(words({ after: main })).toEqual(['Set the main photo'])
    expect(words({ before: main, after: main })).toEqual(['Changed the main photo'])
    expect(words({ before: main })).toEqual(['Removed the main photo'])
  })

  it('gives each detail of one that changed', () => {
    expect(
      mediaDifferenceLines([
        { field: 'title', before: 'The mill', after: 'The old mill' },
        { field: 'date', before: date('ABT 1890'), after: date('1891') },
        { field: 'place', after: { name: 'Fernsby' } },
        { field: 'notes', change: 'added', after: 'By the wheel.' },
      ]),
    ).toEqual([
      'Changed title from The mill to The old mill',
      'Changed date from about 1890 to 1891',
      'Set place to Fernsby',
      'Added a note: “By the wheel.”',
    ])
  })
})
