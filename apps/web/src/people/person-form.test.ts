import { parseTypedDate } from '@dendrogeny/domain'
import { describe, expect, it } from 'vitest'
import {
  emptyPersonForm,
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
