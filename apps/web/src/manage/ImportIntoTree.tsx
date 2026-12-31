import type { CurrentImport } from '@dendrogeny/domain'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import type { Api } from '../api.ts'
import { LINK } from '../ui.tsx'
import { ImportSection } from './ImportSection.tsx'

/**
 * Importing a file, with the way back to one already under way in a tree with people in it
 * (#203, ADR 0014): it may wait a week for its owner's review.
 */
export function ImportIntoTree({
  api,
  accessToken,
  treeId,
  hasPeople,
  onTreeChanged,
}: {
  api: Api
  accessToken: string
  treeId: string
  hasPeople: boolean
  onTreeChanged: () => void
}) {
  const navigate = useNavigate()
  const { data } = useQuery({
    queryKey: ['current-import', treeId],
    queryFn: () => api.fetchCurrentImport(accessToken, treeId),
    enabled: hasPeople,
    staleTime: 0,
    refetchOnMount: 'always',
    // Not one that has ended since an earlier visit.
    gcTime: 0,
  })
  const current = hasPeople ? data?.current : undefined
  return (
    <>
      {current && <UnderWay treeId={treeId} current={current} />}
      {(!current || current.state === 'review') && (
        <ImportSection
          api={api}
          accessToken={accessToken}
          treeId={treeId}
          hasPeople={hasPeople}
          onTreeChanged={onTreeChanged}
          onReview={(importId) => {
            void navigate({ to: '/trees/$treeId/imports/$importId', params: { treeId, importId } })
          }}
        />
      )}
    </>
  )
}

function UnderWay({ treeId, current }: { treeId: string; current: CurrentImport }) {
  const { id, state, expiresAt } = current
  const link = (label: string) => (
    <Link
      to="/trees/$treeId/imports/$importId"
      params={{ treeId, importId: id }}
      className={`self-start ${LINK}`}
    >
      {label}
    </Link>
  )
  if (state !== 'review') {
    return (
      <>
        <p className="text-ink">
          {state === 'matching'
            ? 'A file is being compared with the tree.'
            : 'A file is being merged into the tree.'}
        </p>
        {link('See how it is going')}
      </>
    )
  }
  const until =
    expiresAt === undefined
      ? ''
      : ` until ${new Intl.DateTimeFormat('en-US', { dateStyle: 'long' }).format(new Date(expiresAt))}`
  return (
    <>
      <p className="text-ink">{`A file is waiting for your review${until}.`}</p>
      {link('Review import')}
      <p className="text-quiet">Importing another file takes its place.</p>
    </>
  )
}
