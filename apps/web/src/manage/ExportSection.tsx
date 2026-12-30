import type { ExportResponse } from '@dendrogeny/domain'
import { useState } from 'react'
import { ApiError, type Api } from '../api.ts'
import { LongWait } from '../brand/Loading.tsx'
import { Alert, Button, SESSION_ENDED } from '../ui.tsx'
import { useAlive } from './useAlive.ts'

type State =
  | { kind: 'ready'; message?: string }
  | { kind: 'preparing' }
  | { kind: 'prepared'; exported: ExportResponse }

export interface ExportSectionProps {
  api: Api
  accessToken: string
  treeId: string
  /** Starts a download from the link. Tests pass their own. */
  download?: (url: string) => void
}

function openLink(url: string) {
  // The link names the file as an attachment, so the browser downloads it and stays here.
  window.location.assign(url)
}

/** Writing an export and downloading it (ADR 0009). */
export function ExportSection({
  api,
  accessToken,
  treeId,
  download = openLink,
}: ExportSectionProps) {
  const [state, setState] = useState<State>({ kind: 'ready' })
  const isAlive = useAlive()

  async function prepare() {
    setState({ kind: 'preparing' })
    try {
      const exported = await api.startExport(accessToken, treeId)
      if (!isAlive()) return
      setState({ kind: 'prepared', exported })
      download(exported.url)
    } catch (error) {
      if (!isAlive()) return
      const ended = error instanceof ApiError && error.status === 401
      setState({
        kind: 'ready',
        message: ended ? SESSION_ENDED : "The file couldn't be prepared. Please try again.",
      })
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-quiet">
        A GEDCOM 5.5.1 file with everyone in the tree, for other genealogy programs or as a backup.
      </p>
      {state.kind === 'preparing' ? (
        <LongWait>Preparing the file…</LongWait>
      ) : (
        <Button onClick={() => void prepare()}>Download GEDCOM</Button>
      )}
      {state.kind === 'ready' && state.message !== undefined && <Alert>{state.message}</Alert>}
      {state.kind === 'prepared' && (
        <p className="text-quiet">
          Your download should start. If it doesn&apos;t, use this link:{' '}
          <a
            href={state.exported.url}
            className="break-all text-accent underline underline-offset-4 hover:text-ink"
          >
            {state.exported.fileName}
          </a>
          . The link works for 15 minutes.
        </p>
      )}
    </div>
  )
}
