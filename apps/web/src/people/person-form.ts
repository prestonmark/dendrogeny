import {
  formatDate,
  parseTypedDate,
  personContentSchema,
  PERSON_EVENT_TYPES,
  type Change,
  type GenealogicalDate,
  type Name,
  type Person,
  type PersonEvent,
  type SEXES,
} from '@dendrogeny/domain'

/**
 * The shared person form's state and logic: adding a person (#89) and editing one (#90), and
 * adding relatives (#91) later. Plain React with a reducer, checked with the domain schemas on
 * saving (ADR 0010).
 *
 * When editing, each name, event and note in the form remembers the item of the record it
 * came from (its `source`, an index into the record's list). Saving starts from that item and
 * changes only the fields that were changed, so citations, notes on names and events, raw
 * GEDCOM, coordinates and anything else the form doesn't show are kept exactly.
 */

export type Sex = (typeof SEXES)[number]

/** A person's content, as a create or update change carries it. */
export type PersonContent = Extract<Change, { action: 'create'; type: 'person' }>['record']

export type PersonEventType = (typeof PERSON_EVENT_TYPES)[number]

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
export type NameForm = Record<NameField, string> & { source?: number }

/** The birth or death, as typed. */
export interface EventForm {
  date: string
  place: string
  source?: number
}

export type FormEvent = 'birth' | 'death'
export const FORM_EVENTS: readonly FormEvent[] = ['birth', 'death']

export const OTHER_EVENT_FIELDS = ['type', 'label', 'date', 'place'] as const
export type OtherEventField = (typeof OTHER_EVENT_FIELDS)[number]

/** Any other event, as typed. type is '' until chosen; label names a custom event. */
export interface OtherEventForm {
  type: PersonEventType | ''
  label: string
  date: string
  place: string
  source?: number
}

export interface NoteForm {
  text: string
  source?: number
}

export interface PersonFormState {
  names: NameForm[]
  sex: Sex
  birth: EventForm
  death: EventForm
  events: OtherEventForm[]
  notes: NoteForm[]
}

export type PersonFormAction =
  | { type: 'add-name' }
  | { type: 'remove-name'; index: number }
  | { type: 'name'; index: number; field: NameField; value: string }
  | { type: 'sex'; value: Sex }
  | { type: 'event'; event: FormEvent; field: 'date' | 'place'; value: string }
  | { type: 'add-event' }
  | { type: 'remove-event'; index: number }
  | { type: 'other-event'; index: number; field: OtherEventField; value: string }
  | { type: 'add-note' }
  | { type: 'note'; index: number; value: string }
  | { type: 'remove-note'; index: number }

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
    events: [],
    notes: [],
  }
}

/** A date as its field shows it: as it was written, or its phrase when nothing was. */
export function dateText(date: GenealogicalDate | undefined): string {
  if (!date) return ''
  if (date.original.trim() !== '') return date.original
  return date.phrase ?? ''
}

/** The form for editing a person: their names, first birth and death, other events and notes. */
export function personFormFromRecord(person: Person): PersonFormState {
  const form = emptyPersonForm()
  form.sex = person.sex
  if (person.names.length > 0) {
    form.names = person.names.map((name, source) => {
      const typed = blankName()
      for (const field of NAME_FIELDS) typed[field] = name[field] ?? ''
      return { ...typed, source }
    })
  }
  const events = person.events ?? []
  const birth = events.findIndex((event) => event.type === 'birth')
  const death = events.findIndex((event) => event.type === 'death')
  events.forEach((event, source) => {
    const date = dateText(event.date)
    const place = event.place?.name ?? ''
    if (source === birth) form.birth = { date, place, source }
    else if (source === death) form.death = { date, place, source }
    else form.events.push({ type: event.type, label: event.label ?? '', date, place, source })
  })
  form.notes = (person.notes ?? []).map((text, source) => ({ text, source }))
  return form
}

const isEventType = (value: string): value is PersonEventType =>
  (PERSON_EVENT_TYPES as readonly string[]).includes(value)

const replaceAt = <T>(items: readonly T[], at: number, change: (item: T) => T) =>
  items.map((item, index) => (index === at ? change(item) : item))

const without = <T>(items: readonly T[], at: number) => items.filter((_, index) => index !== at)

export function personFormReducer(
  state: PersonFormState,
  action: PersonFormAction,
): PersonFormState {
  switch (action.type) {
    case 'add-name':
      return { ...state, names: [...state.names, blankName()] }
    case 'remove-name':
      if (state.names.length <= 1) return state
      return { ...state, names: without(state.names, action.index) }
    case 'name':
      return {
        ...state,
        names: replaceAt(state.names, action.index, (name) => ({
          ...name,
          [action.field]: action.value,
        })),
      }
    case 'sex':
      return { ...state, sex: action.value }
    case 'event':
      return { ...state, [action.event]: { ...state[action.event], [action.field]: action.value } }
    case 'add-event':
      return { ...state, events: [...state.events, { type: '', label: '', date: '', place: '' }] }
    case 'remove-event':
      return { ...state, events: without(state.events, action.index) }
    case 'other-event': {
      const { field, value } = action
      return {
        ...state,
        events: replaceAt(state.events, action.index, (event) =>
          field === 'type'
            ? { ...event, type: isEventType(value) ? value : '' }
            : { ...event, [field]: value },
        ),
      }
    }
    case 'add-note':
      return { ...state, notes: [...state.notes, { text: '' }] }
    case 'note':
      return {
        ...state,
        notes: replaceAt(state.notes, action.index, (note) => ({ ...note, text: action.value })),
      }
    case 'remove-note':
      return { ...state, notes: without(state.notes, action.index) }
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

type Errors = FormErrors

/** A name from the form, starting from the one it came from. Undefined when it has no text. */
function nameFromForm(typed: NameForm, source: Name | undefined): Name | undefined {
  const name: Record<string, unknown> = annotationsOf(source)
  for (const field of NAME_FIELDS) {
    const before = source?.[field]
    const value = typed[field] === (before ?? '') ? before : typed[field].trim()
    if (value !== undefined && value !== '') name[field] = value
  }
  const hasText = NAME_FIELDS.some((field) => field !== 'type' && name[field] !== undefined)
  return hasText ? name : undefined
}

/** Everything about a name but its parts and kind: its citations, notes and raw GEDCOM. */
function annotationsOf(source: Name | undefined): Record<string, unknown> {
  const fields: readonly string[] = NAME_FIELDS
  return Object.fromEntries(Object.entries(source ?? {}).filter(([key]) => !fields.includes(key)))
}

/**
 * An event's date and place from the form, on top of the event it came from: an unchanged
 * field keeps its value, a changed date is read again, and a changed place has only its name.
 */
function eventFromForm(
  typed: { date: string; place: string },
  event: PersonEvent,
  source: PersonEvent | undefined,
  dateError: string,
  errors: Errors,
): PersonEvent {
  const result: PersonEvent = { ...event }
  if (typed.date !== dateText(source?.date)) {
    if (typed.date.trim() === '') delete result.date
    else {
      const parsed = parseTypedDate(typed.date)
      if (parsed.warning === 'impossible-date') errors[dateError] = IMPOSSIBLE_DATE
      result.date = parsed.date
    }
  }
  if (typed.place !== (source?.place?.name ?? '')) {
    const place = typed.place.trim()
    if (place === '') delete result.place
    else result.place = { name: place }
  }
  return result
}

/**
 * The record the form describes, or its errors by field. New text is trimmed and empty fields
 * are left out; when editing, `base` is the record the form started from and anything
 * unchanged is kept exactly as it was. Extra names left entirely blank are dropped, as is a
 * new event left blank. A birth or death is kept while it has anything more than its kind.
 * New events go at the end, except a new birth, which goes first.
 */
export function personFromForm(form: PersonFormState, id: string, base?: Person): FormResult {
  const errors: Errors = {}
  const baseEvents = base?.events ?? []

  /** Each kept name's index in the form. */
  const nameIndexes: number[] = []
  const names: Name[] = []
  form.names.forEach((typed, index) => {
    const source = typed.source === undefined ? undefined : base?.names[typed.source]
    const name = nameFromForm(typed, source)
    if (name) {
      nameIndexes.push(index)
      names.push(name)
      return
    }
    // The first name is needed, unless the person had none to begin with.
    if (index > 0 || (base !== undefined && base.names.length === 0)) return
    nameIndexes.push(index)
    const empty = annotationsOf(source)
    if (typed.type.trim() !== '') empty.type = typed.type.trim()
    names.push(empty)
  })

  // Events from the record keep their places in it; new ones are added around them.
  const kept: ({ event: PersonEvent; key: string } | undefined)[] = baseEvents.map(() => undefined)
  const first: { event: PersonEvent; key: string }[] = []
  const last: { event: PersonEvent; key: string }[] = []
  let newDeath: { event: PersonEvent; key: string } | undefined

  for (const key of FORM_EVENTS) {
    const typed = form[key]
    const source = typed.source === undefined ? undefined : baseEvents[typed.source]
    if (!source && typed.date.trim() === '' && typed.place.trim() === '') continue
    const event = eventFromForm(typed, source ?? { type: key }, source, `${key}.date`, errors)
    if (Object.keys(event).length === 1 && source) continue
    const entry = { event, key }
    if (typed.source !== undefined && source) kept[typed.source] = entry
    else if (key === 'birth') first.push(entry)
    else newDeath = entry
  }

  form.events.forEach((typed, index) => {
    const key = `events.${String(index)}`
    const source = typed.source === undefined ? undefined : baseEvents[typed.source]
    const blank = OTHER_EVENT_FIELDS.every((field) => typed[field].trim() === '')
    if (!source && blank) return
    if (typed.type === '') {
      errors[`${key}.type`] = 'Choose the kind of event.'
      return
    }
    const event: PersonEvent = { ...source, type: typed.type }
    if (typed.label !== (source?.label ?? '')) {
      const label = typed.label.trim()
      if (label === '') delete event.label
      else event.label = label
    }
    const entry = { event: eventFromForm(typed, event, source, `${key}.date`, errors), key }
    if (typed.source !== undefined && source) kept[typed.source] = entry
    else last.push(entry)
  })

  const ordered = [
    ...first,
    ...kept.filter((entry) => entry !== undefined),
    ...last,
    ...(newDeath ? [newDeath] : []),
  ]
  const events = ordered.map((entry) => entry.event)
  const eventKeys = ordered.map((entry) => entry.key)

  /** Each kept note's index in the form. */
  const noteIndexes: number[] = []
  const notes: string[] = []
  form.notes.forEach((typed, index) => {
    const before = typed.source === undefined ? undefined : base?.notes?.[typed.source]
    const text = typed.text === before ? before : typed.text.trim()
    if (text === '') return
    noteIndexes.push(index)
    notes.push(text)
  })

  const rest: Partial<Person> = { ...base }
  delete rest.version
  delete rest.names
  delete rest.events
  delete rest.notes
  const record: PersonContent = {
    ...rest,
    id,
    sex: form.sex,
    names,
    ...(events.length > 0 && { events }),
    ...(notes.length > 0 && { notes }),
  }

  const checked = personContentSchema.safeParse(record)
  if (!checked.success) {
    for (const issue of checked.error.issues) {
      const key = fieldOf(issue.path, { nameIndexes, eventKeys, noteIndexes })
      errors[key] ??=
        issue.code === 'too_big'
          ? `Keep this to ${issue.maximum.toLocaleString('en-GB')} characters or fewer.`
          : issue.message
    }
  }

  return Object.keys(errors).length > 0 ? { errors } : { record }
}

/** The form field a schema issue is about. */
function fieldOf(
  path: readonly PropertyKey[],
  indexes: {
    nameIndexes: readonly number[]
    eventKeys: readonly string[]
    noteIndexes: readonly number[]
  },
): string {
  const [section, index, field] = path
  if (typeof index !== 'number') return 'names.0'
  if (section === 'names') {
    const name = `names.${String(indexes.nameIndexes[index] ?? index)}`
    return typeof field === 'string' ? `${name}.${field}` : name
  }
  if (section === 'events') {
    const key = indexes.eventKeys[index] ?? 'birth'
    if (field === 'place') return `${key}.place`
    // The schema's check that a custom event has a label is on the whole event.
    if (field === undefined || field === 'label') return `${key}.label`
    if (field === 'type') return `${key}.type`
    return `${key}.date`
  }
  if (section === 'notes') return `notes.${String(indexes.noteIndexes[index] ?? index)}`
  return 'names.0'
}

/**
 * After a conflict, the form's names, sex, events and notes on top of someone else's latest
 * version: saving again replaces what they changed there, and keeps the rest of theirs.
 */
export function overLatest(latest: Person, content: PersonContent): PersonContent {
  const rest: Partial<Person> = { ...latest }
  delete rest.version
  delete rest.names
  delete rest.events
  delete rest.notes
  return {
    ...rest,
    id: content.id,
    sex: content.sex,
    names: content.names,
    ...(content.events && { events: content.events }),
    ...(content.notes && { notes: content.notes }),
  }
}
