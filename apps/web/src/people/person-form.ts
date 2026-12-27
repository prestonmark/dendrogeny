import {
  formatDate,
  parseTypedDate,
  personContentSchema,
  type Change,
  type SEXES,
} from '@dendrogeny/domain'

/**
 * The shared person form's state and logic (#89): adding the first person here, and adding
 * relatives (#91) and editing (#90) later. Plain React with a reducer, checked with the
 * domain schemas on saving (ADR 0010).
 */

/** A person's content, as a create or update change carries it. */
export type Sex = (typeof SEXES)[number]

/** A person's content, as a create or update change carries it. */
export type PersonContent = Extract<Change, { action: 'create'; type: 'person' }>['record']

export const NAME_FIELDS = [
  'type',
  'prefix',
  'given',
  'nickname',
  'surnamePrefix',
  'surname',
  'suffix',
] as const
export type NameField = (typeof NAME_FIELDS)[number]

/** A name as typed. type is '' when not given. */
export type NameForm = Record<NameField, string>

export interface EventForm {
  date: string
  place: string
}

export type FormEvent = 'birth' | 'death'
export const FORM_EVENTS: readonly FormEvent[] = ['birth', 'death']

export interface PersonFormState {
  names: NameForm[]
  sex: Sex
  birth: EventForm
  death: EventForm
}

export type PersonFormAction =
  | { type: 'add-name' }
  | { type: 'remove-name'; index: number }
  | { type: 'name'; index: number; field: NameField; value: string }
  | { type: 'sex'; value: Sex }
  | { type: 'event'; event: FormEvent; field: keyof EventForm; value: string }

function blankName(): NameForm {
  return {
    type: '',
    prefix: '',
    given: '',
    nickname: '',
    surnamePrefix: '',
    surname: '',
    suffix: '',
  }
}

export function emptyPersonForm(): PersonFormState {
  return {
    names: [blankName()],
    sex: 'unknown',
    birth: { date: '', place: '' },
    death: { date: '', place: '' },
  }
}

export function personFormReducer(
  state: PersonFormState,
  action: PersonFormAction,
): PersonFormState {
  switch (action.type) {
    case 'add-name':
      return { ...state, names: [...state.names, blankName()] }
    case 'remove-name':
      if (state.names.length <= 1) return state
      return { ...state, names: state.names.filter((_, index) => index !== action.index) }
    case 'name':
      return {
        ...state,
        names: state.names.map((name, index) =>
          index === action.index ? { ...name, [action.field]: action.value } : name,
        ),
      }
    case 'sex':
      return { ...state, sex: action.value }
    case 'event':
      return { ...state, [action.event]: { ...state[action.event], [action.field]: action.value } }
  }
}

export type ReadBack =
  | { kind: 'none' }
  | { kind: 'date'; text: string }
  | { kind: 'as-written' }
  | { kind: 'impossible' }

/** How a typed date will be read, shown under its field as it's typed. */
export function readBack(text: string): ReadBack {
  if (text.trim() === '') return { kind: 'none' }
  const { date, warning } = parseTypedDate(text)
  if (warning === 'impossible-date') return { kind: 'impossible' }
  if (warning !== undefined || date.kind === 'phrase') return { kind: 'as-written' }
  return { kind: 'date', text: formatDate(date) }
}

export const IMPOSSIBLE_DATE = "There's no such date. Check the day and month."

/** Field keys, such as names.0.given or birth.date, to their error messages. */
export type FormErrors = Record<string, string>

export type FormResult = { record: PersonContent } | { errors: FormErrors }

/**
 * The record the form describes, every field trimmed and empty ones left out, or its errors
 * by field. Extra names left entirely blank are dropped, and a birth or death is kept when
 * its date or place is filled in.
 */
export function personFromForm(form: PersonFormState, id: string): FormResult {
  const errors: FormErrors = {}

  /** Each kept name's index in the form. */
  const nameIndexes: number[] = []
  const names: PersonContent['names'] = []
  form.names.forEach((typed, index) => {
    const name: Record<string, string> = {}
    for (const field of NAME_FIELDS) {
      const value = typed[field].trim()
      if (value !== '') name[field] = value
    }
    const hasText = NAME_FIELDS.some((field) => field !== 'type' && field in name)
    if (index > 0 && !hasText) return
    nameIndexes.push(index)
    names.push(name)
  })

  /** Each kept event's place in the form. */
  const eventKeys: FormEvent[] = []
  const events: NonNullable<PersonContent['events']> = []
  for (const key of FORM_EVENTS) {
    const date = form[key].date.trim()
    const place = form[key].place.trim()
    if (date === '' && place === '') continue
    const event: NonNullable<PersonContent['events']>[number] = { type: key }
    if (date !== '') {
      const parsed = parseTypedDate(form[key].date)
      if (parsed.warning === 'impossible-date') errors[`${key}.date`] = IMPOSSIBLE_DATE
      event.date = parsed.date
    }
    if (place !== '') event.place = { name: place }
    eventKeys.push(key)
    events.push(event)
  }

  const record: PersonContent = {
    id,
    sex: form.sex,
    names,
    ...(events.length > 0 && { events }),
  }

  const checked = personContentSchema.safeParse(record)
  if (!checked.success) {
    for (const issue of checked.error.issues) {
      const key = fieldOf(issue.path, nameIndexes, eventKeys)
      errors[key] ??=
        issue.code === 'too_big'
          ? `Keep this to ${String(issue.maximum)} characters or fewer.`
          : issue.message
    }
  }

  return Object.keys(errors).length > 0 ? { errors } : { record }
}

/** The form field a schema issue is about. */
function fieldOf(
  path: readonly PropertyKey[],
  nameIndexes: readonly number[],
  eventKeys: readonly FormEvent[],
): string {
  const [section, index, field] = path
  if (section === 'names' && typeof index === 'number') {
    const name = `names.${String(nameIndexes[index] ?? index)}`
    return typeof field === 'string' ? `${name}.${field}` : name
  }
  if (section === 'events' && typeof index === 'number') {
    const key = eventKeys[index] ?? 'birth'
    return `${key}.${field === 'place' ? 'place' : 'date'}`
  }
  return 'names.0'
}
