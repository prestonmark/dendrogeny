import { FIELDSET, LEGEND, SMALL_BUTTON } from '../people/form-parts.tsx'
import { Alert } from '../ui.tsx'
import type { DetailsField, PhotoDetailsForm } from './add-form.ts'
import type { ChosenFile } from './AddPhotosPage.tsx'
import { DetailsFields } from './DetailsFields.tsx'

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
  /** Whose page it's added from, if anyone's, so always linked. */
  personId: string | undefined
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
          <DetailsFields
            isPhoto={file.format !== 'pdf'}
            {...(personId !== undefined && { always: personId })}
            details={details}
            errors={file.errors}
            idOf={idOf}
            onChange={onChange}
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
