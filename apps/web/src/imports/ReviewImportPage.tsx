import type { ImportFailure, ImportJob } from '@dendrogeny/domain'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ApiError } from '../api.ts'
import { Loading, LongWait } from '../brand/Loading.tsx'
import { LoadError, PageHeading, usePageTitle } from '../shell/page.tsx'
import { graphKey } from '../shell/queries.ts'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { Alert, Button, CARD, LINK, SESSION_ENDED } from '../ui.tsx'
import { acceptedPairs, forgetChoices, loadChoices, type Choices } from './choices.ts'
import { MERGE_FAILURE_WORDS } from './failures.ts'
import { FinishedImport } from './FinishedImport.tsx'
import { ProposalReview } from './ProposalReview.tsx'

const route = getRouteApi('/_app/trees/$treeId/imports/$importId')

/** How often to look at an import that's under way. */
export const CHECK_MS = 2000

const UNDER_WAY: readonly ImportJob['state'][] = ['waiting', 'running', 'matching', 'applying']

/**
 * Reviewing a file before it's merged into a tree with people in it (#203, ADR 0014), for the
 * owner: its progress, the matches to accept or not, applying them, and what that did. All of it
 * is at one address, so leaving or loading the page again loses nothing.
 */
export function ReviewImportPage() {
  const { tree } = useTree()
  const { importId } = route.useParams()
  return tree.role === 'owner' ? (
    <Review key={importId} importId={importId} />
  ) : (
    <>
      <Title>Review import</Title>
      <p className="text-ink">Only the tree&apos;s owner can import into it.</p>
      <Link to="/trees/$treeId" params={{ treeId: tree.treeId }} className={`self-start ${LINK}`}>
        Back to the tree
      </Link>
    </>
  )
}

function Title({ children }: { children: string }) {
  usePageTitle(children)
  return <PageHeading>{children}</PageHeading>
}

function Review({ importId }: { importId: string }) {
  const { tree, graph } = useTree()
  const { treeId } = tree
  const { api } = useServices()
  const { user } = useSession()
  const queryClient = useQueryClient()
  const jobKey = ['import', treeId, importId]
  /** The tree version the API said the proposal is behind, though the graph here didn't show it. */
  const [refusedAt, setRefusedAt] = useState<number>()

  const job = useQuery({
    queryKey: jobKey,
    queryFn: () => api.fetchImport(user.accessToken, treeId, importId),
    refetchInterval: ({ state: { data } }) =>
      data !== undefined && UNDER_WAY.includes(data.state) ? CHECK_MS : false,
  })
  const state = job.data?.state
  const failure = job.data?.state === 'failed' ? job.data.failure : undefined

  // It's over, so the tree may have changed, and there's nothing left to decide.
  useEffect(() => {
    if (state === 'done' || (failure !== undefined && failure !== 'tree_changed')) {
      if (Object.keys(loadChoices(importId)).length > 0) forgetChoices()
      void queryClient.invalidateQueries({ queryKey: graphKey(treeId) })
    }
  }, [state, failure, importId, queryClient, treeId])

  // Someone added or changed people since this page loaded the tree, before it was compared.
  const matchedAt = job.data?.state === 'review' ? job.data.treeVersion : undefined
  const behind = matchedAt !== undefined && graph.treeVersion < matchedAt
  useEffect(() => {
    if (behind) void queryClient.invalidateQueries({ queryKey: graphKey(treeId) })
  }, [behind, queryClient, treeId])

  const moveOn = (next: ImportJob) => {
    queryClient.setQueryData<ImportJob>(jobKey, next)
  }
  const rematch = useMutation({
    mutationFn: () => api.rematchImport(user.accessToken, treeId, importId),
    onSuccess: moveOn,
    onError: () => job.refetch(),
  })
  const apply = useMutation({
    mutationFn: ({ choices, treeVersion }: { choices: Choices; treeVersion: number }) =>
      api.applyImport(user.accessToken, treeId, importId, {
        treeVersion,
        accept: acceptedPairs(choices),
      }),
    onSuccess: moveOn,
    onError: async (error, { treeVersion }) => {
      if (error instanceof ApiError && error.code === 'tree_changed') {
        setRefusedAt(treeVersion)
        await queryClient.invalidateQueries({ queryKey: graphKey(treeId) })
      } else if (hasMovedOn(error)) {
        await job.refetch()
      }
    },
  })

  if (job.isPending) return <Loading>Loading the import…</Loading>
  if (job.isError && job.data === undefined) {
    const gone = job.error instanceof ApiError && [400, 404].includes(job.error.status)
    return (
      <>
        <Title>Review import</Title>
        {gone ? (
          <Over treeId={treeId}>This import isn&apos;t here any more.</Over>
        ) : (
          <LoadError error={job.error} what="the import" onRetry={() => void job.refetch()} />
        )}
      </>
    )
  }

  const { data } = job
  switch (data.state) {
    case 'waiting':
    case 'matching':
      return (
        <>
          <Title>Review import</Title>
          <LongWait>Comparing the file with the tree… A large file can take a minute.</LongWait>
        </>
      )
    case 'running':
    case 'applying':
      return (
        <>
          <Title>Review import</Title>
          <LongWait>Merging the file into the tree… A large file can take a minute.</LongWait>
        </>
      )
    case 'done':
      return (
        <>
          <Title>Import finished</Title>
          <FinishedImport report={data.report} />
        </>
      )
    case 'failed':
      return (
        <>
          <Title>Review import</Title>
          {data.failure === 'tree_changed' ? (
            <CompareAgain
              words={MERGE_FAILURE_WORDS.tree_changed}
              busy={rematch.isPending}
              error={rematch.error}
              onCompare={rematch.mutate}
            />
          ) : (
            <Over treeId={treeId}>{MERGE_FAILURE_WORDS[data.failure satisfies ImportFailure]}</Over>
          )}
        </>
      )
    case 'review': {
      const changed = graph.treeVersion > data.treeVersion || refusedAt === data.treeVersion
      return (
        <>
          <Title>Review import</Title>
          <ProposalReview
            // Compared again, the answers that still stand are read back.
            key={`${String(data.treeVersion)} ${data.matchedAt}`}
            job={data}
            notice={
              changed && (
                <CompareAgain
                  words="The tree has changed since the file was compared with it. Compare them again before you apply it. The answers that still fit are kept."
                  focus={refusedAt === data.treeVersion}
                  busy={rematch.isPending}
                  error={rematch.error}
                  onCompare={rematch.mutate}
                />
              )
            }
            refreshJob={() => job.refetch()}
            changed={changed}
            applying={apply.isPending}
            failure={apply.isError ? applyFailure(apply.error) : undefined}
            onApply={(choices) => {
              apply.mutate({ choices, treeVersion: data.treeVersion })
            }}
          />
        </>
      )
    }
  }
}

/** Whether the import is no longer waiting for review, so the page should show how it stands. */
function hasMovedOn(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    ['expired', 'not_ready', 'import_in_progress', 'not_found'].includes(error.code ?? '')
  )
}

/** What to say when Apply fails, unless the page shows why in another way. */
function applyFailure(error: unknown): string | undefined {
  if (error instanceof ApiError) {
    if (error.status === 401) return SESSION_ENDED
    if (error.code === 'tree_changed' || hasMovedOn(error)) return undefined
    if (error.code === 'clear_in_progress') return "The tree is being cleared, so it can't change."
    if (error.code === 'clone_in_progress') {
      return 'The tree is still being copied. Wait for it to finish, then try again.'
    }
  }
  return "We couldn't start that. Please try again."
}

/** Says the file and the tree need comparing again, and does it. */
function CompareAgain({
  words,
  focus = false,
  busy,
  error,
  onCompare,
}: {
  words: string
  /** Whether it answers something pressed further down the page. */
  focus?: boolean
  busy: boolean
  error: unknown
  onCompare: () => void
}) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (focus) box.current?.focus()
  }, [focus])
  return (
    <div ref={box} tabIndex={-1} className={`${CARD} focus:outline-none`}>
      <p className="text-ink">{words}</p>
      {error !== null && <Alert>We couldn&apos;t start that. Please try again.</Alert>}
      <Button disabled={busy} onClick={onCompare}>
        Compare again
      </Button>
    </div>
  )
}

/** An import there's nothing more to do with, but start another. */
function Over({ treeId, children }: { treeId: string; children: ReactNode }) {
  return (
    <>
      <p className="text-ink">{children}</p>
      <Link to="/trees/$treeId/manage" params={{ treeId }} className={`self-start ${LINK}`}>
        Import a file
      </Link>
    </>
  )
}
