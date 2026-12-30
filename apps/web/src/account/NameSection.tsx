import { displayNameProblem, MAX_DISPLAY_NAME_LENGTH, type Me } from '@dendrogeny/domain'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState, type SubmitEvent } from 'react'
import { ApiError } from '../api.ts'
import { meKey } from '../shell/queries.ts'
import { useServices, useSession } from '../shell/services.tsx'
import { Alert, Button, CARD, FIELD, SESSION_ENDED, Status } from '../ui.tsx'

const PROBLEMS = {
  too_long: `Use ${String(MAX_DISPLAY_NAME_LENGTH)} characters or fewer.`,
  control_character: 'Take out any tabs or line breaks.',
} as const

function saveFailure(error: unknown): string {
  if (error instanceof ApiError && error.status === 401) return SESSION_ENDED
  return "We couldn't save your name. Please try again."
}

/**
 * Your name on Your account (#171): set, change or clear the name the site shows for you.
 * Saving updates the copy of GET /api/me every page shares, so the header can use it (#172).
 */
export function NameSection({ current }: { current: string | undefined }) {
  const { api } = useServices()
  const { user } = useSession()
  const queryClient = useQueryClient()
  const headingId = useId()
  const hintId = useId()
  const errorId = useId()
  const field = useRef<HTMLInputElement>(null)
  const [saved, setSaved] = useState(current ?? '')
  const [value, setValue] = useState(current ?? '')
  const [error, setError] = useState<string>()
  const [failure, setFailure] = useState<string>()
  const [done, setDone] = useState<string>()
  /** Focus goes to the field when the name it holds is refused. */
  const focusField = useRef(false)

  useEffect(() => {
    if (!focusField.current) return
    focusField.current = false
    field.current?.focus()
  })

  const save = useMutation({
    mutationFn: (name: string) => api.setDisplayName(user.accessToken, name),
    onMutate: () => {
      setFailure(undefined)
      setDone(undefined)
    },
    onSuccess: ({ name }) => {
      setSaved(name ?? '')
      setValue(name ?? '')
      setDone(name === null ? 'Your name is cleared.' : 'Your name is saved.')
      queryClient.setQueryData<Me>(meKey, (me) => {
        if (!me) return me
        if (name !== null) return { ...me, name }
        const cleared = { ...me }
        delete cleared.name
        return cleared
      })
    },
    onError: (caught) => {
      setFailure(saveFailure(caught))
    },
  })

  function submit(event: SubmitEvent) {
    event.preventDefault()
    const problem = displayNameProblem(value)
    if (problem !== undefined) {
      setError(PROBLEMS[problem])
      focusField.current = true
      return
    }
    setError(undefined)
    save.mutate(value)
  }

  return (
    <section aria-labelledby={headingId} className={CARD}>
      <h2 id={headingId} className="text-xl font-semibold">
        Your name
      </h2>
      <form noValidate onSubmit={submit} className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <p id={hintId} className="text-quiet">
            The name the site shows for you. Members of your trees see it in their history. Leave it
            empty to have none.
          </p>
          {error !== undefined && (
            <p id={errorId} className="text-sm font-semibold text-danger">
              {error}
            </p>
          )}
          <input
            ref={field}
            type="text"
            autoComplete="name"
            value={value}
            aria-labelledby={headingId}
            aria-invalid={error !== undefined || undefined}
            aria-describedby={error !== undefined ? `${errorId} ${hintId}` : hintId}
            onChange={(event) => {
              setValue(event.target.value)
              setError(undefined)
              setDone(undefined)
            }}
            className={`${FIELD} sm:max-w-md ${error !== undefined ? 'border-danger' : ''}`}
          />
        </div>
        {failure !== undefined && <Alert>{failure}</Alert>}
        {done !== undefined && <Status>{done}</Status>}
        <Button type="submit" disabled={save.isPending || value.trim() === saved}>
          {save.isPending ? 'Saving…' : 'Save your name'}
        </Button>
      </form>
    </section>
  )
}
