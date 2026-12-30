import { NAME_TYPES, PERSON_EVENT_TYPES, type Person } from '@dendrogeny/domain'
import { useEffect, useId, useReducer, useRef, useState, type ReactNode } from 'react'
import { Alert, Button, FIELD, LABEL } from '../ui.tsx'
import { eventTypeTitle } from './person-details.ts'
import {
  emptyPersonForm,
  FORM_EVENTS,
  IMPOSSIBLE_DATE,
  OTHER_EVENT_FIELDS,
  personFormReducer,
  personFromForm,
  readBack,
  type FormErrors,
  type FormEvent,
  type NameField,
  type PersonContent,
  type PersonFormAction,
  type PersonFormState,
  type Sex,
} from './person-form.ts'

/** Shown in this order, with "Not known" last as the default. */
const SEX_ORDER: readonly Sex[] = ['female', 'male', 'other', 'unknown']

const SEX_LABELS: Record<Sex, string> = {
  female: 'Female',
  male: 'Male',
  other: 'Other',
  unknown: 'Not known',
}

const NAME_TYPE_LABELS: Record<(typeof NAME_TYPES)[number], string> = {
  birth: 'Birth name',
  married: 'Married name',
  aka: 'Also known as',
  other: 'Other',
}

const NAME_LABELS: Record<Exclude<NameField, 'type'>, string> = {
  given: 'Given names',
  surname: 'Surname',
  prefix: 'Title',
  nickname: 'Nickname',
  surnamePrefix: 'Surname prefix',
  suffix: 'Suffix',
}

/** Name parts in the order they're shown: the two most people fill in, then the rest. */
const SHOWN_NAME_PARTS = [
  'given',
  'surname',
  'prefix',
  'nickname',
  'surnamePrefix',
  'suffix',
] as const

const EVENT_LABELS: Record<FormEvent, string> = { birth: 'Birth', death: 'Death' }

/** The kinds of event offered for other events, a custom one last. */
const OTHER_EVENT_TYPES = PERSON_EVENT_TYPES.filter((type) => type !== 'custom')

/** A secondary button, such as Add or Remove. */
const SMALL_BUTTON =
  'min-h-11 self-start rounded-full border border-quiet bg-surface px-4 py-2 text-sm font-semibold text-ink hover:bg-highlight focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus'

const FIELDSET = 'flex flex-col gap-4 rounded-2xl border border-line bg-surface p-5'
const LEGEND = 'px-1 text-lg font-semibold text-ink'
const HINT = 'text-sm text-quiet'
const ERROR_TEXT = 'text-sm font-semibold text-danger'

/** Every field key, in the order the form shows them, for the error summary. */
function fieldOrder(form: PersonFormState): string[] {
  const names = form.names.flatMap((_, index) => [
    `names.${String(index)}`,
    `names.${String(index)}.type`,
    ...SHOWN_NAME_PARTS.map((part) => `names.${String(index)}.${part}`),
  ])
  return [
    ...names,
    ...FORM_EVENTS.flatMap((event) => [`${event}.date`, `${event}.place`]),
    ...form.events.flatMap((_, index) =>
      OTHER_EVENT_FIELDS.map((field) => `events.${String(index)}.${field}`),
    ),
    ...form.notes.map((_, index) => `notes.${String(index)}`),
  ]
}

/**
 * The person form (ADR 0010): names, sex, birth and death with date and place, other events
 * and notes. Errors go next to their fields, and a summary linking to each takes focus.
 * Saving is the page's: it gets the checked record. When editing, `base` is the record the
 * form started from, and what the form doesn't show is kept from it.
 */
export function PersonForm({
  personId,
  initial = emptyPersonForm(),
  base,
  saving,
  locked = false,
  failure,
  notice,
  onSave,
  cancel,
}: {
  personId: string
  initial?: PersonFormState
  base?: Person
  saving: boolean
  /** Saving is no longer possible, such as when the person has been deleted. */
  locked?: boolean
  /** Why the last save failed, from the page. */
  failure: string | undefined
  /** More from the page, below the failure, such as someone else's latest version. */
  notice?: ReactNode
  onSave: (record: PersonContent) => void
  /** The link back, without saving. */
  cancel: ReactNode
}) {
  const [form, update] = useReducer(personFormReducer, initial)
  const [errors, setErrors] = useState<FormErrors>({})

  /** Changes the form, and drops the errors of what changed: they were about the old value. */
  const dispatch = (action: PersonFormAction) => {
    update(action)
    const stale = (key: string): boolean => {
      switch (action.type) {
        case 'name':
          return (
            key === `names.${String(action.index)}` ||
            key === `names.${String(action.index)}.${action.field}`
          )
        case 'remove-name':
          // The names after it move up, so their errors would point at the wrong name.
          return key.startsWith('names.')
        case 'event':
          return key === `${action.event}.${action.field}`
        case 'other-event':
          return key === `events.${String(action.index)}.${action.field}`
        case 'note':
          return key === `notes.${String(action.index)}`
        case 'remove-event':
          return key.startsWith('events.')
        case 'remove-note':
          return key.startsWith('notes.')
        default:
          return false
      }
    }
    if (Object.keys(errors).some(stale)) {
      setErrors(Object.fromEntries(Object.entries(errors).filter(([key]) => !stale(key))))
    }
  }
  const prefix = useId()
  const summary = useRef<HTMLDivElement>(null)
  const failureBox = useRef<HTMLDivElement>(null)
  /** A field to focus once it has rendered, such as a name just added. */
  const focusNext = useRef<string>(undefined)
  const showSummary = useRef(false)

  const idOf = (key: string) => `${prefix}-${key.replace(/\./g, '-')}`

  /** A name's own error belongs to its given names field, the first a person fills in. */
  const fieldIdOf = (key: string) => idOf(/^names\.\d+$/.test(key) ? `${key}.given` : key)

  useEffect(() => {
    if (focusNext.current !== undefined) {
      document.getElementById(focusNext.current)?.focus()
      focusNext.current = undefined
    }
    if (showSummary.current) {
      showSummary.current = false
      summary.current?.focus()
    }
  })

  useEffect(() => {
    if (failure !== undefined) failureBox.current?.focus()
  }, [failure])

  const errorOf = (key: string): string | undefined => errors[key]

  const submit = () => {
    const result = personFromForm(form, personId, base)
    if ('errors' in result) {
      setErrors(result.errors)
      showSummary.current = true
      return
    }
    setErrors({})
    onSave(result.record)
  }

  const ordered = fieldOrder(form).flatMap((key) => {
    const message = errors[key]
    return message === undefined ? [] : [{ key, message }]
  })

  /**
   * A text field with its label, error and hints, linked for screen readers. Hints go below the
   * box, so boxes side by side start level whether or not one has a hint (#174).
   */
  const textField = (
    key: string,
    label: string,
    value: string,
    onChange: (value: string) => void,
    hints: { id: string; node: ReactNode }[] = [],
    errorKey = key,
    after?: { id: string; node: ReactNode },
  ) => {
    const id = idOf(key)
    const error = errorOf(errorKey)
    const errorId = `${id}-error`
    const describedBy = [
      ...hints.map((hint) => hint.id),
      ...(error ? [errorId] : []),
      ...(after ? [after.id] : []),
    ]
    return (
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className={LABEL}>
          {label}
        </label>
        {error !== undefined && (
          <p id={errorId} className={ERROR_TEXT}>
            {error}
          </p>
        )}
        <input
          id={id}
          type="text"
          value={value}
          autoComplete="off"
          aria-invalid={error !== undefined || undefined}
          aria-describedby={describedBy.length > 0 ? describedBy.join(' ') : undefined}
          onChange={(event) => {
            onChange(event.target.value)
          }}
          className={`${FIELD} ${error !== undefined ? 'border-danger' : ''}`}
        />
        {hints.map((hint) => (
          <div key={hint.id} id={hint.id}>
            {hint.node}
          </div>
        ))}
        {/* Last, so nothing else moves as this changes with typing. */}
        {after && <div id={after.id}>{after.node}</div>}
      </div>
    )
  }

  /**
   * A date field: below the box a hint, when asked for, then how the date will be read. Once saving
   * has said there's no such date, the error says it, not the read-back too.
   */
  const dateField = (
    key: string,
    value: string,
    withHint: boolean,
    onChange: (value: string) => void,
  ) => {
    const id = idOf(key)
    const read = readBack(value)
    const repeatsError = read.kind === 'impossible' && errorOf(key) === IMPOSSIBLE_DATE
    const hint = {
      id: `${id}-hint`,
      node: <p className={HINT}>Such as 12 March 1850, about 1850 or between 1850 and 1855.</p>,
    }
    return textField(
      key,
      'Date',
      value,
      onChange,
      withHint ? [hint] : [],
      key,
      read.kind !== 'none' && !repeatsError
        ? { id: `${id}-read`, node: <DateReadBack read={read} /> }
        : undefined,
    )
  }

  return (
    <form
      noValidate
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      {ordered.length > 0 && (
        <div
          ref={summary}
          role="alert"
          tabIndex={-1}
          aria-labelledby={`${prefix}-summary`}
          className="flex flex-col gap-2 rounded-2xl border-2 border-danger bg-surface p-5 focus:outline-2 focus:outline-offset-2 focus:outline-focus"
        >
          <h2 id={`${prefix}-summary`} className="text-lg font-semibold text-ink">
            Check {ordered.length === 1 ? 'this field' : 'these fields'}
          </h2>
          <ul className="flex flex-col gap-1">
            {ordered.map(({ key, message }) => (
              <li key={key}>
                <a
                  href={`#${fieldIdOf(key)}`}
                  className="font-semibold text-danger underline underline-offset-4"
                  onClick={(event) => {
                    event.preventDefault()
                    document.getElementById(fieldIdOf(key))?.focus()
                  }}
                >
                  {message}
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}

      {form.names.map((name, index) => {
        const at = `names.${String(index)}`
        const legend = index === 0 ? 'Name' : `Name ${String(index + 1)}`
        const kindId = idOf(`${at}.type`)
        return (
          // Names have no identity of their own; removing one re-renders those after it.
          <fieldset key={index} className={FIELDSET}>
            <legend className={LEGEND}>{legend}</legend>
            <div className="grid gap-4 sm:grid-cols-2">
              {SHOWN_NAME_PARTS.map((part) => (
                <div key={part}>
                  {textField(
                    `${at}.${part}`,
                    NAME_LABELS[part],
                    name[part],
                    (value) => {
                      dispatch({ type: 'name', index, field: part, value })
                    },
                    [],
                    // A name's own error, such as having no name parts, shows by given names.
                    part === 'given' && errors[at] !== undefined ? at : `${at}.${part}`,
                  )}
                </div>
              ))}
              <div className="flex flex-col gap-1.5">
                <label htmlFor={kindId} className={LABEL}>
                  Kind of name
                </label>
                <select
                  id={kindId}
                  value={name.type}
                  onChange={(event) => {
                    dispatch({ type: 'name', index, field: 'type', value: event.target.value })
                  }}
                  className={FIELD}
                >
                  <option value="">Not given</option>
                  {NAME_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {NAME_TYPE_LABELS[type]}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {index > 0 && (
              <button
                type="button"
                aria-label={`Remove name ${String(index + 1)}`}
                onClick={() => {
                  dispatch({ type: 'remove-name', index })
                  focusNext.current = `${prefix}-add-name`
                }}
                className="min-h-11 self-start rounded-full border border-quiet px-4 py-2 text-sm font-semibold text-ink hover:bg-highlight focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
              >
                Remove
              </button>
            )}
          </fieldset>
        )
      })}
      <button
        id={`${prefix}-add-name`}
        type="button"
        onClick={() => {
          dispatch({ type: 'add-name' })
          focusNext.current = idOf(`names.${String(form.names.length)}.given`)
        }}
        className="min-h-11 self-start rounded-full border border-quiet bg-surface px-4 py-2 text-sm font-semibold text-ink hover:bg-highlight focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        Add another name
      </button>

      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>Sex</legend>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          {SEX_ORDER.map((sex) => (
            <label key={sex} className="flex min-h-11 items-center gap-2 text-ink">
              <input
                type="radio"
                name={`${prefix}-sex`}
                value={sex}
                checked={form.sex === sex}
                onChange={() => {
                  dispatch({ type: 'sex', value: sex })
                }}
                className="size-5 accent-accent"
              />
              {SEX_LABELS[sex]}
            </label>
          ))}
        </div>
      </fieldset>

      {FORM_EVENTS.map((event) => {
        const typed = form[event]
        return (
          <fieldset key={event} className={FIELDSET}>
            <legend className={LEGEND}>{EVENT_LABELS[event]}</legend>
            <div className="grid gap-4 sm:grid-cols-2">
              {dateField(`${event}.date`, typed.date, true, (value) => {
                dispatch({ type: 'event', event, field: 'date', value })
              })}
              {textField(`${event}.place`, 'Place', typed.place, (value) => {
                dispatch({ type: 'event', event, field: 'place', value })
              })}
            </div>
          </fieldset>
        )
      })}

      <section aria-labelledby={`${prefix}-events`} className="flex flex-col gap-4">
        <h2 id={`${prefix}-events`} className={LEGEND}>
          Other events
        </h2>
        {form.events.length === 0 && <p className={HINT}>Such as a baptism, a census or a move.</p>}
        {form.events.map((typed, index) => {
          const at = `events.${String(index)}`
          const number = String(index + 1)
          const kindId = idOf(`${at}.type`)
          const kindError = errorOf(`${at}.type`)
          return (
            // Like names, events have no identity of their own in the form.
            <fieldset key={index} className={FIELDSET}>
              <legend className={LEGEND}>Event {number}</legend>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor={kindId} className={LABEL}>
                    Kind of event
                  </label>
                  {kindError !== undefined && (
                    <p id={`${kindId}-error`} className={ERROR_TEXT}>
                      {kindError}
                    </p>
                  )}
                  <select
                    id={kindId}
                    value={typed.type}
                    aria-invalid={kindError !== undefined || undefined}
                    aria-describedby={kindError !== undefined ? `${kindId}-error` : undefined}
                    onChange={(event) => {
                      dispatch({
                        type: 'other-event',
                        index,
                        field: 'type',
                        value: event.target.value,
                      })
                    }}
                    className={`${FIELD} ${kindError !== undefined ? 'border-danger' : ''}`}
                  >
                    <option value="">Choose…</option>
                    {OTHER_EVENT_TYPES.map((type) => (
                      <option key={type} value={type}>
                        {eventTypeTitle(type)}
                      </option>
                    ))}
                    <option value="custom">Something else</option>
                  </select>
                </div>
                {typed.type === 'custom' &&
                  textField(`${at}.label`, 'Name of event', typed.label, (value) => {
                    dispatch({ type: 'other-event', index, field: 'label', value })
                  })}
                {dateField(`${at}.date`, typed.date, false, (value) => {
                  dispatch({ type: 'other-event', index, field: 'date', value })
                })}
                {textField(`${at}.place`, 'Place', typed.place, (value) => {
                  dispatch({ type: 'other-event', index, field: 'place', value })
                })}
              </div>
              <button
                type="button"
                aria-label={`Remove event ${number}`}
                onClick={() => {
                  dispatch({ type: 'remove-event', index })
                  focusNext.current = `${prefix}-add-event`
                }}
                className={SMALL_BUTTON}
              >
                Remove
              </button>
            </fieldset>
          )
        })}
        <button
          id={`${prefix}-add-event`}
          type="button"
          onClick={() => {
            dispatch({ type: 'add-event' })
            focusNext.current = idOf(`events.${String(form.events.length)}.type`)
          }}
          className={SMALL_BUTTON}
        >
          Add an event
        </button>
      </section>

      <section aria-labelledby={`${prefix}-notes`} className="flex flex-col gap-4">
        <h2 id={`${prefix}-notes`} className={LEGEND}>
          Notes
        </h2>
        {form.notes.map((note, index) => {
          const at = `notes.${String(index)}`
          const id = idOf(at)
          const number = String(index + 1)
          const error = errorOf(at)
          return (
            <div key={index} className="flex flex-col gap-1.5">
              <label htmlFor={id} className={LABEL}>
                Note {number}
              </label>
              {error !== undefined && (
                <p id={`${id}-error`} className={ERROR_TEXT}>
                  {error}
                </p>
              )}
              <textarea
                id={id}
                value={note.text}
                rows={4}
                aria-invalid={error !== undefined || undefined}
                aria-describedby={error !== undefined ? `${id}-error` : undefined}
                onChange={(event) => {
                  dispatch({ type: 'note', index, value: event.target.value })
                }}
                className={`${FIELD} ${error !== undefined ? 'border-danger' : ''}`}
              />
              <button
                type="button"
                aria-label={`Remove note ${number}`}
                onClick={() => {
                  dispatch({ type: 'remove-note', index })
                  focusNext.current = `${prefix}-add-note`
                }}
                className={SMALL_BUTTON}
              >
                Remove
              </button>
            </div>
          )
        })}
        <button
          id={`${prefix}-add-note`}
          type="button"
          onClick={() => {
            dispatch({ type: 'add-note' })
            focusNext.current = idOf(`notes.${String(form.notes.length)}`)
          }}
          className={SMALL_BUTTON}
        >
          Add a note
        </button>
      </section>

      {failure !== undefined && (
        <div ref={failureBox} tabIndex={-1} className="focus:outline-none">
          <Alert>{failure}</Alert>
        </div>
      )}
      {notice}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-5">
        <Button type="submit" disabled={saving || locked}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
        {cancel}
      </div>
    </form>
  )
}

function DateReadBack({ read }: { read: ReturnType<typeof readBack> }) {
  switch (read.kind) {
    case 'date':
      return <p className="text-sm text-ink">Reads as: {read.text}</p>
    case 'as-written':
      return (
        <p className={HINT}>We can&apos;t read this as a date, so it will be kept as written.</p>
      )
    case 'impossible':
      return <p className={ERROR_TEXT}>{IMPOSSIBLE_DATE}</p>
    case 'none':
      return null
  }
}
