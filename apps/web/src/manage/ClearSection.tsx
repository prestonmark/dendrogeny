import type { ClearCounts, ClearFailure } from '@dendrogeny/domain'
import { useId, useState, type SubmitEvent } from 'react'
import { ApiError, type Api } from '../api.ts'
import { LongWait } from '../brand/Loading.tsx'
import { Alert, Button, FIELD, LABEL, SESSION_ENDED, sleep } from '../ui.tsx'
import { useAlive } from './useAlive.ts'

const FAILURES: Record<ClearFailure, string> = {
  timed_out: 'Clearing stopped before it finished. Clear the tree again to delete the rest.',
  internal_error: 'Something went wrong while clearing. Clear the tree again to delete the rest.',
}

const REFUSALS: Record<string, string> = {
  import_in_progress: 'An import is running. Wait for it to finish, then clear the tree.',
  clear_in_progress: 'The tree is already being cleared.',
  clone_in_progress: 'The tree is still being copied. Wait for it to finish, then clear it.',
}

type State = { kind: 'confirming'; message?: string; deleted?: ClearCounts } | { kind: 'clearing' }

export interface ClearSectionProps {
  api: Api
  accessToken: string
  treeId: string
  treeName: string
  /** How long to wait between checks on the job. */
  pollMs?: number
  /** Called once when a clear finishes, done or failed, as either changes the tree. */
  onTreeChanged?: () => void
}

/**
 * Clearing the tree, once the owner has typed its exact name, then following the clear job
 * until it is done (ADR 0009).
 */
export function ClearSection({
  api,
  accessToken,
  treeId,
  treeName,
  pollMs = 2000,
  onTreeChanged,
}: ClearSectionProps) {
  const [state, setState] = useState<State>({ kind: 'confirming' })
  const [typed, setTyped] = useState('')
  const isAlive = useAlive()
  const inputId = useId()
  // Exactly the name, as the API checks it: no trimming or folding of case.
  const confirmed = typed === treeName

  const fail = (message: string) => {
    if (isAlive()) setState({ kind: 'confirming', message })
  }

  async function run() {
    setState({ kind: 'clearing' })
    let clearId: string
    try {
      clearId = (await api.startClear(accessToken, treeId, typed)).id
    } catch (error) {
      fail(refusal(error))
      return
    }
    while (isAlive()) {
      let job
      try {
        job = await api.fetchClear(accessToken, treeId, clearId)
      } catch (error) {
        fail(
          error instanceof ApiError && error.status === 401
            ? SESSION_ENDED
            : "We couldn't check on the clear. Reload the page to see how it went.",
        )
        return
      }
      if (!isAlive()) return
      if (job.state === 'done' || job.state === 'failed') onTreeChanged?.()
      if (job.state === 'done') {
        setTyped('')
        setState({ kind: 'confirming', deleted: job.deleted })
        return
      }
      if (job.state === 'failed') {
        fail(FAILURES[job.failure])
        return
      }
      await sleep(pollMs)
    }
  }

  function submit(event: SubmitEvent) {
    event.preventDefault()
    if (confirmed) void run()
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-quiet">
        Clearing deletes every person, family, source, photo and document in {treeName}, so you can
        import again. Its members stay. This can&apos;t be undone.
      </p>
      {state.kind === 'clearing' ? (
        <LongWait>Clearing… A large tree can take a minute or two.</LongWait>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-3">
          <label htmlFor={inputId} className={LABEL}>
            Type the tree&apos;s name, {treeName}, to confirm
          </label>
          <input
            id={inputId}
            type="text"
            autoComplete="off"
            spellCheck={false}
            value={typed}
            onChange={(event) => {
              setTyped(event.target.value)
            }}
            className={`${FIELD} sm:max-w-sm`}
          />
          {state.message !== undefined && <Alert>{state.message}</Alert>}
          {state.deleted !== undefined && <p className="text-ink">{cleared(state.deleted)}</p>}
          <Button type="submit" variant="danger" disabled={!confirmed}>
            Clear the tree
          </Button>
        </form>
      )}
    </div>
  )
}

function cleared({ people, families, sources }: ClearCounts): string {
  const count = (n: number, one: string, many: string) => `${String(n)} ${n === 1 ? one : many}`
  return `Cleared. ${count(people, 'person', 'people')}, ${count(families, 'family', 'families')} and ${count(sources, 'source', 'sources')} were deleted.`
}

function refusal(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return SESSION_ENDED
    if (error.code !== undefined && error.code in REFUSALS) return REFUSALS[error.code] ?? ''
  }
  return 'Something went wrong. Please try again.'
}
