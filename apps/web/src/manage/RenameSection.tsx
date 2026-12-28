import { MAX_TREE_NAME_LENGTH, renameTreeRequestSchema } from '@dendrogeny/domain'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState, type SubmitEvent } from 'react'
import { ApiError, type Api } from '../api.ts'
import { Alert, Button, FIELD, LABEL, SESSION_ENDED, Status } from '../ui.tsx'

const REFUSALS: Record<string, string> = {
  import_in_progress: 'An import is running. Wait for it to finish, then rename the tree.',
  clear_in_progress: 'The tree is being cleared. Wait for it to finish, then rename it.',
}

function renameFailure(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return SESSION_ENDED
    if (error.status === 403) return "You're no longer an owner of this tree."
    const known = error.code === undefined ? undefined : REFUSALS[error.code]
    if (known !== undefined) return known
  }
  return "We couldn't rename the tree. Please try again."
}

export interface RenameSectionProps {
  api: Api
  accessToken: string
  treeId: string
  treeName: string
  /** Called with the new name once it's saved, so the header and tree list can show it. */
  onRenamed: (name: string) => void
}

/**
 * Renaming the tree (#120), by the same rules as naming a new one. Only the name changes, so
 * the tree's graph stays current (ADR 0012).
 */
export function RenameSection({
  api,
  accessToken,
  treeId,
  treeName,
  onRenamed,
}: RenameSectionProps) {
  const fieldId = useId()
  const errorId = `${fieldId}-error`
  const field = useRef<HTMLInputElement>(null)
  const [name, setName] = useState(treeName)
  const [error, setError] = useState<string>()
  const [failure, setFailure] = useState<string>()
  const [renamedTo, setRenamedTo] = useState<string>()
  /** Focus goes to the field when the name it holds is refused. */
  const focusField = useRef(false)

  useEffect(() => {
    if (!focusField.current) return
    focusField.current = false
    field.current?.focus()
  })

  const rename = useMutation({
    mutationFn: (newName: string) => api.renameTree(accessToken, treeId, newName),
    onMutate: () => {
      setFailure(undefined)
      setRenamedTo(undefined)
    },
    onSuccess: (renamed) => {
      setName(renamed.name)
      setRenamedTo(renamed.name)
      onRenamed(renamed.name)
    },
    onError: (caught) => {
      setFailure(renameFailure(caught))
    },
  })

  function submit(event: SubmitEvent) {
    event.preventDefault()
    const parsed = renameTreeRequestSchema.safeParse({ name })
    if (!parsed.success) {
      setError(
        name.trim() === ''
          ? 'Give the tree a name.'
          : `Keep the name to ${String(MAX_TREE_NAME_LENGTH)} characters or fewer.`,
      )
      focusField.current = true
      return
    }
    setError(undefined)
    rename.mutate(parsed.data.name)
  }

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={fieldId} className={LABEL}>
          Name
        </label>
        {error !== undefined && (
          <p id={errorId} className="text-sm font-semibold text-danger">
            {error}
          </p>
        )}
        <input
          ref={field}
          id={fieldId}
          type="text"
          autoComplete="off"
          value={name}
          aria-invalid={error !== undefined || undefined}
          aria-describedby={error !== undefined ? errorId : undefined}
          onChange={(event) => {
            setName(event.target.value)
            setError(undefined)
            setRenamedTo(undefined)
          }}
          className={`${FIELD} sm:max-w-md ${error !== undefined ? 'border-danger' : ''}`}
        />
      </div>
      {failure !== undefined && <Alert>{failure}</Alert>}
      {renamedTo !== undefined && <Status>Renamed to {renamedTo}.</Status>}
      <Button type="submit" disabled={rename.isPending || name.trim() === treeName}>
        {rename.isPending ? 'Saving…' : 'Save'}
      </Button>
    </form>
  )
}
