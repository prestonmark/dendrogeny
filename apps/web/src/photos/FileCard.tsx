import { useId, useRef, useState, type ReactNode } from 'react'
import {
  DateReadBack,
  ERROR_TEXT,
  FIELDSET,
  HINT,
  LEGEND,
  SMALL_BUTTON,
} from '../people/form-parts.tsx'
import { IMPOSSIBLE_DATE, readBack } from '../people/person-form.ts'
import { PersonField } from '../search/PersonField.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { Alert, FIELD, LABEL } from '../ui.tsx'
import { todayText, type DetailsField, type PhotoDetailsForm } from './add-form.ts'
import type { ChosenFile } from './AddPhotosPage.tsx'

/** One file chosen: what it is, who's in it, and how far adding it has got. */
export function FileCard({
  file,
  personId,
  sending,
  idOf,
  onChange,
  onRemove,
}: {
  file: ChosenFile
  /** Whose page it's added from, so always linked. */
  personId: string
  /** Any file is being added, so nothing can change. */
  sending: boolean
  idOf: (field: DetailsField) => string
  onChange: (changes: Partial<PhotoDetailsForm>) => void
  onRemove: () => void
}) {
  const { name, state, details, progress, failure } = file
  const legend = <legend className={`${LEGEND} max-w-full break-all`}>{name}</legend>

  if (state === 'saved') {
    return (
      <fieldset className={FIELDSET}>
        {legend}
        <p className="font-semibold text-ink">Added</p>
      </fieldset>
    )
  }
  if (state === 'preparing') {
    return (
      <fieldset className={FIELDSET}>
        {legend}
        <p className="text-quiet">Getting it ready…</p>
        <RemoveButton name={name} onRemove={onRemove} disabled={sending} />
      </fieldset>
    )
  }

  return (
    <fieldset className={FIELDSET} disabled={sending}>
      {legend}
      {progress !== undefined &&
        (progress < 100 ? (
          <div
            role="progressbar"
            aria-label={`Sending ${name}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress}
            className="h-3 w-full overflow-hidden rounded-full border border-quiet bg-surface"
          >
            <div className="h-full bg-accent" style={{ width: `${String(progress)}%` }} />
          </div>
        ) : (
          <p className="text-quiet">Sent. Checking and saving it…</p>
        ))}
      {failure !== undefined && <Alert>{failure}</Alert>}
      <div className="flex flex-col gap-4 sm:flex-row sm:gap-5">
        {file.picture !== undefined && (
          <img
            src={file.picture}
            alt=""
            className="h-40 w-full rounded-xl bg-highlight object-contain sm:size-40 sm:shrink-0"
          />
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <TextField
            id={idOf('title')}
            label="Title"
            value={details.title}
            error={file.errors.title}
            onChange={(title) => {
              onChange({ title })
            }}
          />
          <DateField
            id={idOf('date')}
            value={details.date}
            error={file.errors.date}
            onChange={(date) => {
              onChange({ date })
            }}
          />
          <TextField
            id={idOf('place')}
            label="Place"
            value={details.place}
            error={file.errors.place}
            onChange={(place) => {
              onChange({ place })
            }}
          />
          <TextField
            id={idOf('note')}
            label="Note"
            lines={2}
            value={details.note}
            error={file.errors.note}
            onChange={(note) => {
              onChange({ note })
            }}
          />
          <LinkedPeople
            isPhoto={file.format !== 'pdf'}
            personId={personId}
            others={details.others}
            onChange={(others) => {
              onChange({ others })
            }}
          />
        </div>
      </div>
      {!sending && <RemoveButton name={name} onRemove={onRemove} />}
    </fieldset>
  )
}

export function RemoveButton({
  name,
  onRemove,
  disabled = false,
}: {
  name: string
  onRemove: () => void
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      aria-label={`Remove ${name}`}
      onClick={onRemove}
      disabled={disabled}
      className={SMALL_BUTTON}
    >
      Remove
    </button>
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

/** Who it's linked to: the person it's added from, and any others. */
function LinkedPeople({
  isPhoto,
  personId,
  others,
  onChange,
}: {
  isPhoto: boolean
  personId: string
  others: readonly string[]
  onChange: (others: string[]) => void
}) {
  const { graph } = useTree()
  const headingId = useId()
  const heading = useRef<HTMLParagraphElement>(null)
  const [said, setSaid] = useState('')
  const nameOf = (id: string) =>
    graph.people.find((person) => person.id === id)?.name || 'No name recorded'

  return (
    <div className="flex flex-col gap-2">
      <p ref={heading} id={headingId} tabIndex={-1} className={`${LABEL} focus:outline-none`}>
        {isPhoto ? 'In this photo' : 'About'}
      </p>
      <ul aria-labelledby={headingId} className="flex flex-col gap-2">
        <li className="text-ink">{nameOf(personId)}</li>
        {others.map((id) => (
          <li key={id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-ink">
            {nameOf(id)}
            <button
              type="button"
              aria-label={`Unlink ${nameOf(id)}`}
              onClick={() => {
                onChange(others.filter((other) => other !== id))
                setSaid(`${nameOf(id)} unlinked.`)
                heading.current?.focus()
              }}
              className={SMALL_BUTTON}
            >
              Unlink
            </button>
          </li>
        ))}
      </ul>
      <p role="status" className="sr-only">
        {said}
      </p>
      <PersonField
        graph={graph}
        label={isPhoto ? 'Who else is in it?' : 'Who else is it about?'}
        personId={undefined}
        afterPick="clear"
        onPick={(id) => {
          if (id === personId || others.includes(id)) {
            setSaid(`${nameOf(id)} is already linked.`)
            return
          }
          onChange([...others, id])
          setSaid(`${nameOf(id)} linked.`)
        }}
      />
    </div>
  )
}
