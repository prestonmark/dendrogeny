import { MAX_IMPORT_BYTES, type ImportFailure, type ImportJobReport } from '@dendrogeny/domain'
import { useId, useState, type SubmitEvent } from 'react'
import { ApiError, type Api } from '../api.ts'
import { LongWait } from '../brand/Loading.tsx'
import { Alert, Button, FIELD, LABEL, SESSION_ENDED, sleep } from '../ui.tsx'
import { ImportReport } from './ImportReport.tsx'
import { useAlive } from './useAlive.ts'

const FAILURES: Record<ImportFailure, string> = {
  unreadable_file: "This doesn't look like a GEDCOM file, or it couldn't be read.",
  unsupported_encoding:
    "This file uses an old character set (ANSEL) that isn't supported. Export it from your genealogy program again as UTF-8.",
  tree_not_empty: 'The tree already has people in it. Clear it first, then import.',
  file_too_large: 'The file was larger than allowed.',
  record_too_large: 'One record in the file is too large to store, so nothing was imported.',
  not_uploaded: "The file didn't arrive in time. Please try again.",
  timed_out: 'The import took too long and stopped. Clear the tree, then try again.',
  internal_error: 'Something went wrong while importing, so nothing was kept. Please try again.',
  // Only an import into a tree with data ends these ways, from the review page (#203).
  tree_changed:
    'The tree was changed while the file was being compared with it. Please import the file again.',
  expired: "The import wasn't reviewed in time, so the file was deleted. Please import it again.",
  replaced: 'Another import was started, which took the place of this one.',
}

/** What the API's refusals mean to the owner. */
const REFUSALS: Record<string, string> = {
  tree_not_empty: FAILURES.tree_not_empty,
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
}

/**
 * Choosing a GEDCOM file, uploading it straight to storage, then following the import job
 * until it is done (ADR 0009).
 */
export function ImportSection({
  api,
  accessToken,
  treeId,
  pollMs = 2000,
  onTreeChanged,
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
    try {
      const started = await api.startImport(accessToken, treeId, chosen.size)
      importId = started.importId
      try {
        await api.uploadImport(started.upload, chosen)
      } catch {
        fail("The upload didn't work. Check your connection and try again.")
        return
      }
    } catch (error) {
      fail(refusal(error))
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
        fail(FAILURES[job.failure])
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
        Imports go into an empty tree. The file goes straight to private storage and is deleted once
        it has been read.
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
