import { parseDate, parseTypedDate, type Person } from '@dendrogeny/domain'
import { describe, expect, it } from 'vitest'
import {
  emptyPersonForm,
  personFormFromRecord,
  personFormReducer,
  personFromForm,
  readBack,
  type PersonFormState,
} from './person-form.ts'

// The shared person form's logic (#89): its state, reading dates back, and turning it into a
// record checked with the schemas in packages/domain. Made-up people.

const ID = '13131313-1313-4131-8131-000000000001'

function form(change: (state: PersonFormState) => void = () => undefined): PersonFormState {
  const state = emptyPersonForm()
  change(state)
  return state
}

const blankName = {
  type: '',
  prefix: '',
  given: '',
  nickname: '',
  surnamePrefix: '',
  surname: '',
  suffix: '',
}

describe('emptyPersonForm', () => {
  it('has one blank name, an unknown sex and no birth or death', () => {
    expect(emptyPersonForm()).toEqual({
      names: [blankName],
      sex: 'unknown',
      birth: { date: '', place: '' },
      death: { date: '', place: '' },
      events: [],
      notes: [],
    })
  })
})

describe('personFormReducer', () => {
  it('adds, changes and removes names', () => {
    let state = personFormReducer(emptyPersonForm(), { type: 'add-name' })
    expect(state.names).toHaveLength(2)
    state = personFormReducer(state, { type: 'name', index: 1, field: 'surname', value: 'Quince' })
    state = personFormReducer(state, { type: 'name', index: 1, field: 'type', value: 'married' })
    expect(state.names[1]).toEqual({ ...blankName, type: 'married', surname: 'Quince' })
    state = personFormReducer(state, { type: 'remove-name', index: 1 })
    expect(state.names).toEqual([blankName])
  })

  it('never removes the only name', () => {
    expect(personFormReducer(emptyPersonForm(), { type: 'remove-name', index: 0 }).names).toEqual([
      blankName,
    ])
  })

  it('sets the sex and the birth and death', () => {
    let state = personFormReducer(emptyPersonForm(), { type: 'sex', value: 'female' })
    state = personFormReducer(state, {
      type: 'event',
      event: 'birth',
      field: 'date',
      value: '1850',
    })
    state = personFormReducer(state, {
      type: 'event',
      event: 'death',
      field: 'place',
      value: 'Mossbury',
    })
    expect(state).toMatchObject({
      sex: 'female',
      birth: { date: '1850', place: '' },
      death: { date: '', place: 'Mossbury' },
    })
  })
})

describe('readBack', () => {
  it('says nothing for an empty date', () => {
    expect(readBack('  ')).toEqual({ kind: 'none' })
  })

  it('reads each kind of date back in words', () => {
    expect(readBack('12 mar 1850')).toEqual({ kind: 'date', text: '12 March 1850' })
    expect(readBack('abt 1850')).toEqual({ kind: 'date', text: 'about 1850' })
    expect(readBack('c. 1850')).toEqual({ kind: 'date', text: 'about 1850' })
    expect(readBack('est 1850')).toEqual({ kind: 'date', text: 'estimated 1850' })
    expect(readBack('bef 1850')).toEqual({ kind: 'date', text: 'before 1850' })
    expect(readBack('aft 1850')).toEqual({ kind: 'date', text: 'after 1850' })
    expect(readBack('bet 1850 and 1855')).toEqual({ kind: 'date', text: 'between 1850 and 1855' })
    expect(readBack('from 1850 to 1855')).toEqual({ kind: 'date', text: 'from 1850 to 1855' })
    expect(readBack('March 12, 1850')).toEqual({ kind: 'date', text: '12 March 1850' })
  })

  it('says when a date will be kept as written', () => {
    expect(readBack('in the great frost')).toEqual({ kind: 'as-written' })
    expect(readBack('3/12/1850')).toEqual({ kind: 'as-written' })
  })

  it('says when there is no such date', () => {
    expect(readBack('31 Feb 1850')).toEqual({ kind: 'impossible' })
  })
})

describe('personFromForm', () => {
  it('builds the record, trimming every field', () => {
    const result = personFromForm(
      form((state) => {
        state.sex = 'female'
        state.names[0] = { ...blankName, given: ' Hazel ', surname: 'Brightwater  ' }
        state.birth = { date: 'abt 1850', place: ' Little Fenwick' }
        state.death = { date: '1910', place: '' }
      }),
      ID,
    )
    expect(result).toEqual({
      record: {
        id: ID,
        sex: 'female',
        names: [{ given: 'Hazel', surname: 'Brightwater' }],
        events: [
          {
            type: 'birth',
            date: parseTypedDate('abt 1850').date,
            place: { name: 'Little Fenwick' },
          },
          { type: 'death', date: parseTypedDate('1910').date },
        ],
      },
    })
  })

  it('keeps every part and kind of name, and leaves out blank extra names', () => {
    const result = personFromForm(
      form((state) => {
        state.names = [
          {
            type: 'birth',
            prefix: 'Rev.',
            given: 'Silas',
            nickname: 'Sy',
            surnamePrefix: 'de',
            surname: 'Quillfeather',
            suffix: 'Jr.',
          },
          { ...blankName, type: 'married' },
          { ...blankName, type: 'aka', nickname: 'Old Sy' },
        ]
      }),
      ID,
    )
    expect(result).toEqual({
      record: {
        id: ID,
        sex: 'unknown',
        names: [
          {
            type: 'birth',
            prefix: 'Rev.',
            given: 'Silas',
            nickname: 'Sy',
            surnamePrefix: 'de',
            surname: 'Quillfeather',
            suffix: 'Jr.',
          },
          { type: 'aka', nickname: 'Old Sy' },
        ],
      },
    })
  })

  it('keeps a birth or death with only a place, and a date it cannot read as written', () => {
    const result = personFromForm(
      form((state) => {
        state.names[0] = { ...blankName, given: 'Wren' }
        state.birth = { date: '', place: 'Mossbury' }
        state.death = { date: 'in the great frost', place: '' }
      }),
      ID,
    )
    expect(result).toEqual({
      record: {
        id: ID,
        sex: 'unknown',
        names: [{ given: 'Wren' }],
        events: [
          { type: 'birth', place: { name: 'Mossbury' } },
          { type: 'death', date: parseTypedDate('in the great frost').date },
        ],
      },
    })
  })

  describe('errors, by field', () => {
    it('needs a given name, surname or nickname, as the schema says, in every name it keeps', () => {
      expect(personFromForm(emptyPersonForm(), ID)).toEqual({
        errors: { 'names.0': 'A name needs a given name, surname or nickname' },
      })
      const titleOnly = form((state) => {
        state.names = [
          { ...blankName, given: 'Silas' },
          { ...blankName, prefix: 'Rev.' },
        ]
      })
      expect(personFromForm(titleOnly, ID)).toEqual({
        errors: { 'names.1': 'A name needs a given name, surname or nickname' },
      })
    })

    it('says when text is too long', () => {
      const long = 'x'.repeat(501)
      const result = personFromForm(
        form((state) => {
          state.names[0] = { ...blankName, given: long }
          state.death = { date: '1910', place: long }
        }),
        ID,
      )
      expect(result).toEqual({
        errors: {
          'names.0.given': 'Keep this to 500 characters or fewer.',
          'death.place': 'Keep this to 500 characters or fewer.',
        },
      })
    })

    it('refuses a date that cannot exist', () => {
      const result = personFromForm(
        form((state) => {
          state.names[0] = { ...blankName, given: 'Wren' }
          state.birth = { date: '31 Feb 1850', place: '' }
        }),
        ID,
      )
      expect(result).toEqual({
        errors: { 'birth.date': "There's no such date. Check the day and month." },
      })
    })
  })
})

// Editing a person (#90): the form starts from their record, and saving changes only what the
// form shows, keeping citations, notes on names and events, raw GEDCOM and everything else.

const SOURCE = '13131313-1313-4131-8131-000000000099'

function dated(text: string, phrase?: string) {
  return parseDate(text, phrase).date
}

/** Someone with a bit of everything, as an import leaves them. */
const RICH_CONTENT: Omit<Person, 'version'> = {
  id: ID,
  gedcomId: 'I23',
  sex: 'female',
  names: [
    {
      type: 'birth',
      given: 'Hazel ',
      surname: 'Brightwater',
      citations: [{ sourceId: SOURCE, page: 'folio 2' }],
      notes: ['Spelled Hazell in the register.'],
    },
    { type: 'married', given: 'Hazel', surname: 'Quince' },
  ],
  events: [
    { type: 'baptism', date: dated('2 APR 1850'), notes: ['At home.'] },
    {
      type: 'birth',
      date: dated('ABT MAR 1850'),
      place: { name: 'Little Fenwick', latitude: 52.1, longitude: -1.2 },
      citations: [{ sourceId: SOURCE, page: 'Baptisms 1850', quality: 3 }],
    },
    { type: 'residence', date: dated('@#DJULIAN@ 1700/01'), place: { name: 'Mossbury' } },
    // A phrase alone, as GEDCOM 7 writes it: the date's own text is empty.
    { type: 'death', date: dated('', 'in the great frost') },
    { type: 'custom', label: 'Apprenticeship', description: 'To a weaver', age: '14y' },
    { type: 'burial', raw: [{ tag: '_PLOT', value: '7', children: [] }] },
  ],
  attributes: [{ type: 'occupation', value: 'Weaver' }],
  citations: [{ sourceId: SOURCE }],
  notes: ['Kept the village records.\n'],
  raw: [{ tag: '_UID', value: 'ABC', children: [] }],
}

const RICH: Person = { ...RICH_CONTENT, version: 4 }
const richEvents = RICH.events ?? []

/** The rich person's form, changed by the test. */
function richForm(change: (state: PersonFormState) => void = () => undefined) {
  const state = personFormFromRecord(RICH)
  change(state)
  return state
}

describe('personFormFromRecord', () => {
  it('fills every name, the sex, the first birth and death, the other events and the notes', () => {
    expect(personFormFromRecord(RICH)).toMatchObject({
      names: [
        { ...blankName, type: 'birth', given: 'Hazel ', surname: 'Brightwater' },
        { ...blankName, type: 'married', given: 'Hazel', surname: 'Quince' },
      ],
      sex: 'female',
      // A date shows as it was written, or as a phrase when nothing was written.
      birth: { date: 'ABT MAR 1850', place: 'Little Fenwick' },
      death: { date: 'in the great frost', place: '' },
      events: [
        { type: 'baptism', label: '', date: '2 APR 1850', place: '' },
        { type: 'residence', label: '', date: '@#DJULIAN@ 1700/01', place: 'Mossbury' },
        { type: 'custom', label: 'Apprenticeship', date: '', place: '' },
        { type: 'burial', label: '', date: '', place: '' },
      ],
      notes: [{ text: 'Kept the village records.\n' }],
    })
  })

  it('starts someone with no recorded name with one blank name', () => {
    const form = personFormFromRecord({ id: ID, sex: 'unknown', names: [], version: 1 })
    expect(form.names).toEqual([blankName])
    expect(form.events).toEqual([])
  })
})

describe('personFromForm, editing', () => {
  it('gives back the record exactly as it was when nothing is changed', () => {
    expect(personFromForm(richForm(), ID, RICH)).toEqual({ record: RICH_CONTENT })
  })

  it("changes a name part, keeping the name's citations and notes", () => {
    const result = personFromForm(
      richForm((state) => {
        state.names[0] = { ...state.names[0], given: 'Hazel Ann' } as (typeof state.names)[0]
      }),
      ID,
      RICH,
    )
    expect(result).toEqual({
      record: {
        ...RICH_CONTENT,
        names: [{ ...RICH.names[0], given: 'Hazel Ann' }, RICH.names[1]],
      },
    })
  })

  it("reads a changed date, keeping the event's place, citations and position", () => {
    const result = personFromForm(
      richForm((state) => {
        state.birth.date = 'March 12, 1850'
      }),
      ID,
      RICH,
    )
    const events = [...richEvents]
    events[1] = { ...richEvents[1], type: 'birth', date: parseTypedDate('March 12, 1850').date }
    expect(result).toEqual({ record: { ...RICH_CONTENT, events } })
  })

  it("replaces a changed place, which no longer has the old place's coordinates", () => {
    const result = personFromForm(
      richForm((state) => {
        state.birth.place = 'Mossbury'
      }),
      ID,
      RICH,
    )
    if (!('record' in result)) throw new Error('expected a record')
    expect(result.record.events?.[1]).toEqual({ ...richEvents[1], place: { name: 'Mossbury' } })
  })

  it('keeps a birth with citations when its date and place are cleared, and drops a bare death', () => {
    const result = personFromForm(
      richForm((state) => {
        state.birth = { ...state.birth, date: '', place: '' }
        state.death = { ...state.death, date: ' ', place: '' }
      }),
      ID,
      RICH,
    )
    if (!('record' in result)) throw new Error('expected a record')
    expect(result.record.events).toEqual([
      richEvents[0],
      { type: 'birth', citations: richEvents[1]?.citations },
      richEvents[2],
      richEvents[4],
      richEvents[5],
    ])
  })

  it('removes, adds and changes other events, adding new ones at the end', () => {
    let state = personFormReducer(richForm(), { type: 'remove-event', index: 0 })
    state = personFormReducer(state, { type: 'add-event' })
    state = personFormReducer(state, {
      type: 'other-event',
      index: 3,
      field: 'type',
      value: 'census',
    })
    state = personFormReducer(state, {
      type: 'other-event',
      index: 3,
      field: 'date',
      value: '1881',
    })
    state = personFormReducer(state, {
      type: 'other-event',
      index: 3,
      field: 'place',
      value: 'Mossbury',
    })
    // Another added and left blank, which is dropped.
    state = personFormReducer(state, { type: 'add-event' })
    state = personFormReducer(state, {
      type: 'other-event',
      index: 1,
      field: 'label',
      value: 'Indenture',
    })

    const result = personFromForm(state, ID, RICH)
    if (!('record' in result)) throw new Error('expected a record')
    expect(result.record.events).toEqual([
      richEvents[1],
      richEvents[2],
      richEvents[3],
      { ...richEvents[4], label: 'Indenture' },
      richEvents[5],
      { type: 'census', date: parseTypedDate('1881').date, place: { name: 'Mossbury' } },
    ])
  })

  it('adds a birth or death the record lacked: a birth first, a death last', () => {
    const plain: Person = {
      id: ID,
      sex: 'male',
      names: [{ given: 'Rowan' }],
      events: [{ type: 'residence', place: { name: 'Mossbury' } }],
      version: 1,
    }
    const state = personFormFromRecord(plain)
    state.birth.date = '1820'
    state.death.place = 'Little Fenwick'
    const result = personFromForm(state, ID, plain)
    if (!('record' in result)) throw new Error('expected a record')
    expect(result.record.events).toEqual([
      { type: 'birth', date: parseTypedDate('1820').date },
      { type: 'residence', place: { name: 'Mossbury' } },
      { type: 'death', place: { name: 'Little Fenwick' } },
    ])
  })

  it('adds, changes and removes notes, trimming new ones and dropping blank ones', () => {
    let state = personFormReducer(richForm(), { type: 'add-note' })
    state = personFormReducer(state, { type: 'note', index: 1, value: '  Moved to Mossbury.  ' })
    state = personFormReducer(state, { type: 'add-note' })
    let result = personFromForm(state, ID, RICH)
    if (!('record' in result)) throw new Error('expected a record')
    expect(result.record.notes).toEqual(['Kept the village records.\n', 'Moved to Mossbury.'])

    state = personFormReducer(state, { type: 'remove-note', index: 0 })
    result = personFromForm(state, ID, RICH)
    if (!('record' in result)) throw new Error('expected a record')
    expect(result.record.notes).toEqual(['Moved to Mossbury.'])

    state = personFormReducer(state, { type: 'remove-note', index: 0 })
    result = personFromForm(state, ID, RICH)
    if (!('record' in result)) throw new Error('expected a record')
    expect(result.record).not.toHaveProperty('notes')
  })

  it('leaves someone with no recorded name without one, when none is typed', () => {
    const nameless: Person = { id: ID, sex: 'unknown', names: [], version: 1 }
    const state = personFormFromRecord(nameless)
    state.sex = 'male'
    expect(personFromForm(state, ID, nameless)).toEqual({
      record: { id: ID, sex: 'male', names: [] },
    })
  })

  describe('errors, by field', () => {
    it('asks for the kind of an event with a date or place', () => {
      let state = personFormReducer(richForm(), { type: 'add-event' })
      state = personFormReducer(state, {
        type: 'other-event',
        index: 4,
        field: 'date',
        value: '1881',
      })
      expect(personFromForm(state, ID, RICH)).toEqual({
        errors: { 'events.4.type': 'Choose the kind of event.' },
      })
    })

    it('asks a custom event for its name, as the schema says', () => {
      const state = personFormReducer(richForm(), {
        type: 'other-event',
        index: 2,
        field: 'label',
        value: '  ',
      })
      expect(personFromForm(state, ID, RICH)).toEqual({
        errors: { 'events.2.label': 'A custom type needs a label' },
      })
    })

    it('refuses an impossible date in another event, and a note that is too long', () => {
      let state = personFormReducer(richForm(), {
        type: 'other-event',
        index: 0,
        field: 'date',
        value: '31 Feb 1850',
      })
      state = personFormReducer(state, { type: 'note', index: 0, value: 'x'.repeat(20_001) })
      expect(personFromForm(state, ID, RICH)).toEqual({
        errors: {
          'events.0.date': "There's no such date. Check the day and month.",
          'notes.0': 'Keep this to 20,000 characters or fewer.',
        },
      })
    })
  })
})
