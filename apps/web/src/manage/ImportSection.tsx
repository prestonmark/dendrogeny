import { MAX_IMPORT_BYTES, type ImportJobReport } from '@dendrogeny/domain'
import { useId, useState, type SubmitEvent } from 'react'
import { ApiError, type Api } from '../api.ts'
import { LongWait } from '../brand/Loading.tsx'
import { IMPORT_FAILURE_WORDS } from '../imports/failures.ts'
import { Alert, Button, FIELD, LABEL, SESSION_ENDED, sleep } from '../ui.tsx'
import { ImportReport } from './ImportReport.tsx'
import { useAlive } from './useAlive.ts'

/** What the API's refusals mean to the owner. */
const REFUSALS: Record<string, string> = {
  tree_not_empty: IMPORT_FAILURE_WORDS.tree_not_empty,
  import_in_progress: 'Another import is already running. Wait for it to finish.',
  clear_in_progress: "The tree is being cleared. Import when it's done.",
  clone_in_progress: 'The tree is still being copied. Wait for it to finish.',
}

type State =
  | { kind: 'choosing'; message?: string }
  | { kind: 'uploading' }
  | { kind: 'importing' }
  | { kind: 'done'; report: ImportJobReport }

export interface ImportSectionProps {
  api: Api
  accessToken: string
  treeId: string
  /** How long to wait between checks on the job. */
  pollMs?: number
  /** Called once when an import finishes, done or failed, as either changes the tree. */
  onTreeChanged?: () => void
  /** Whether the tree has people in it, so the file is merged into it once reviewed (#203). */
  hasPeople?: boolean
  /** Called with a merged import once its file is uploaded, to go to its review. */
  onReview?: (importId: string) => void
}

/**
 * Choosing a GEDCOM file, uploading it straight to storage, then following the import job
 * until it is done (ADR 0009). In a tree with people in it, the job is followed and reviewed on
 * a page of its own instead (ADR 0014).
 */
export function ImportSection({
  api,
  accessToken,
  treeId,
  pollMs = 2000,
  onTreeChanged,
  hasPeople = false,
  onReview,
}: ImportSectionProps) {
  const [state, setState] = useState<State>({ kind: 'choosing' })
  const [file, setFile] = useState<File | undefined>()
  const isAlive = useAlive()
  const inputId = useId()

  const fail = (message: string) => {
    if (isAlive()) setState({ kind: 'choosing', message })
  }

  async function run(chosen: File) {
    setState({ kind: 'uploading' })
    let importId: string
    let merged = hasPeople && onReview !== undefined
    const startMerged = () => api.startImport(accessToken, treeId, chosen.size, { merge: true })
    try {
      let started
      try {
        started = merged
          ? await startMerged()
          : await api.startImport(accessToken, treeId, chosen.size)
      } catch (error) {
        // Someone has added people since this page loaded the tree. Nothing is written before
        // the review, so the file can be compared with them.
        const found = error instanceof ApiError && error.code === 'tree_not_empty'
        if (merged || !found || !onReview) throw error
        merged = true
        started = await startMerged()
      }
      importId = started.importId
      try {
        await api.uploadToStorage(started.upload, chosen)
      } catch {
        fail("The upload didn't work. Check your connection and try again.")
        return
      }
    } catch (error) {
      fail(refusal(error))
      return
    }

    if (merged) {
      if (isAlive()) onReview?.(importId)
      return
    }

    while (isAlive()) {
      let job
      try {
        job = await api.fetchImport(accessToken, treeId, importId)
      } catch (error) {
        fail(
          error instanceof ApiError && error.status === 401
            ? SESSION_ENDED
            : "We couldn't check on the import. Reload the page to see how it went.",
        )
        return
      }
      if (!isAlive()) return
      if (job.state === 'done' || job.state === 'failed') onTreeChanged?.()
      if (job.state === 'done') {
        setState({ kind: 'done', report: job.report })
        return
      }
      if (job.state === 'failed') {
        fail(IMPORT_FAILURE_WORDS[job.failure])
        return
      }
      setState({ kind: 'importing' })
      await sleep(pollMs)
    }
  }

  function submit(event: SubmitEvent) {
    event.preventDefault()
    if (!file) {
      setState({ kind: 'choosing', message: 'Choose a GEDCOM file first.' })
    } else if (file.size > MAX_IMPORT_BYTES) {
      setState({
        kind: 'choosing',
        message: 'This file is larger than 20 MB, the largest that can be imported.',
      })
    } else if (file.size === 0) {
      setState({ kind: 'choosing', message: 'This file is empty.' })
    } else {
      void run(file)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-quiet">
        {hasPeople
          ? "The file is compared with the people already in this tree. You choose who is the same person, and nothing changes until then. The file goes straight to private storage, and is deleted once it's merged, or after a week."
          : 'Imports go into an empty tree. The file goes straight to private storage and is deleted once it has been read.'}
      </p>
      {state.kind === 'choosing' && (
        <form onSubmit={submit} className="flex flex-col gap-3">
          <label htmlFor={inputId} className={LABEL}>
            GEDCOM file
          </label>
          <input
            id={inputId}
            type="file"
            accept=".ged,.gedcom"
            onChange={(event) => {
              setFile(event.target.files?.[0])
            }}
            className={`${FIELD} file:mr-3 file:rounded-full file:border-0 file:bg-highlight file:px-4 file:py-1.5 file:font-semibold file:text-ink`}
          />
          {state.message !== undefined && <Alert>{state.message}</Alert>}
          <Button type="submit">Import</Button>
        </form>
      )}
      {state.kind === 'uploading' && <LongWait>Uploading the file…</LongWait>}
      {state.kind === 'importing' && (
        <LongWait>Importing… A large file can take a minute or two.</LongWait>
      )}
      {state.kind === 'done' && (
        <section aria-labelledby={`${inputId}-done`} className="flex flex-col gap-3">
          <h3 id={`${inputId}-done`} className="text-lg font-semibold text-ink">
            Imported
          </h3>
          <ImportReport report={state.report} />
        </section>
      )}
    </div>
  )
}

function refusal(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return SESSION_ENDED
    if (error.code !== undefined && error.code in REFUSALS) return REFUSALS[error.code] ?? ''
  }
  return 'Something went wrong. Please try again.'
}
