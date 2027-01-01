import type { ReactNode } from 'react'
import { DateReadBack, ERROR_TEXT, HINT, SMALL_BUTTON } from '../people/form-parts.tsx'
import { IMPOSSIBLE_DATE, readBack } from '../people/person-form.ts'
import { FIELD, LABEL } from '../ui.tsx'
import {
  todayText,
  type DetailsErrors,
  type DetailsField,
  type PhotoDetailsForm,
} from './add-form.ts'
import { LinkFields } from './LinkFields.tsx'

/** What's said of a photo or document, and what it's linked to: for adding (#238) and editing (#239). */
export function DetailsFields({
  isPhoto,
  always,
  details,
  errors,
  idOf,
  onChange,
}: {
  isPhoto: boolean
  /** Someone who can't be unlinked: whose page it's added from. */
  always?: string
  details: PhotoDetailsForm
  errors: DetailsErrors
  idOf: (field: DetailsField) => string
  onChange: (changes: Partial<PhotoDetailsForm>) => void
}) {
  return (
    <>
      <TextField
        id={idOf('title')}
        label="Title"
        value={details.title}
        error={errors.title}
        onChange={(title) => {
          onChange({ title })
        }}
      />
      <DateField
        id={idOf('date')}
        value={details.date}
        error={errors.date}
        onChange={(date) => {
          onChange({ date })
        }}
      />
      <TextField
        id={idOf('place')}
        label="Place"
        value={details.place}
        error={errors.place}
        onChange={(place) => {
          onChange({ place })
        }}
      />
      <TextField
        id={idOf('note')}
        label="Note"
        lines={Math.min(8, Math.max(2, details.note.split('\n').length))}
        value={details.note}
        error={errors.note}
        onChange={(note) => {
          onChange({ note })
        }}
      />
      <LinkFields isPhoto={isPhoto} always={always} details={details} onChange={onChange} />
    </>
  )
}

/** A field with its label, its error above the box and any help below, as the person form's. */
function TextField({
  id,
  label,
  value,
  error,
  lines = 1,
  onChange,
  children,
}: {
  id: string
  label: string
  value: string
  error: string | undefined
  lines?: number
  onChange: (value: string) => void
  /** Help below the box, read with it. */
  children?: ReactNode
}) {
  const describedBy = [
    ...(error !== undefined ? [`${id}-error`] : []),
    ...(children !== undefined ? [`${id}-help`] : []),
  ]
  const shared = {
    id,
    value,
    'aria-invalid': error !== undefined || undefined,
    'aria-describedby': describedBy.length > 0 ? describedBy.join(' ') : undefined,
    onChange: (event: { target: { value: string } }) => {
      onChange(event.target.value)
    },
    className: `${FIELD} ${error !== undefined ? 'border-danger' : ''}`,
  }
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      {error !== undefined && (
        <p id={`${id}-error`} className={ERROR_TEXT}>
          {error}
        </p>
      )}
      {lines > 1 ? (
        <textarea rows={lines} {...shared} />
      ) : (
        <input type="text" autoComplete="off" {...shared} />
      )}
      {children !== undefined && <div id={`${id}-help`}>{children}</div>}
    </div>
  )
}

function DateField({
  id,
  value,
  error,
  onChange,
}: {
  id: string
  value: string
  error: string | undefined
  onChange: (value: string) => void
}) {
  const empty = value.trim() === ''
  const read = readBack(value)
  const repeatsError = read.kind === 'impossible' && error === IMPOSSIBLE_DATE
  return (
    <div className="flex flex-col gap-2">
      <TextField id={id} label="Date" value={value} error={error} onChange={onChange}>
        {empty ? (
          <p className={HINT}>Such as 12 March 1950, June 1950 or about 1950.</p>
        ) : repeatsError ? undefined : (
          <DateReadBack read={read} />
        )}
      </TextField>
      {empty && (
        <button
          type="button"
          onClick={() => {
            onChange(todayText())
            // This button goes, so the keyboard carries on from the date.
            document.getElementById(id)?.focus()
          }}
          className={SMALL_BUTTON}
        >
          Today
        </button>
      )}
    </div>
  )
}
