import type { Conflict, RecordHistoryPage } from '@dendrogeny/domain'
import { useQueries } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Fragment } from 'react'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { LINK } from '../ui.tsx'
import { copiedPersonName } from './record-lookup.ts'
import { RECORD_NOUNS } from './words.ts'

/**
 * Says which records a change needs that are no longer in the tree: each by its name in its
 * latest copy, linked to the change that deleted it, where it can be put back.
 */
export function MissingRecords({ what, missing }: { what: string; missing: readonly Conflict[] }) {
  const { api } = useServices()
  const { user } = useSession()
  const { tree } = useTree()
  const { treeId } = tree
  const histories = useQueries({
    queries: missing.map(({ type, id }) => ({
      queryKey: ['missing-record', treeId, type, id],
      queryFn: () =>
        type === 'source'
          ? api.fetchSourceHistory(user.accessToken, treeId, id)
          : type === 'media'
            ? api.fetchMediaHistory(user.accessToken, treeId, id)
            : api.fetchPersonHistory(user.accessToken, treeId, id),
      staleTime: 0,
    })),
  })
  return (
    <>
      {`${what} needs records no longer in the tree: `}
      {missing.map((record, index) => (
        <Fragment key={`${record.type}-${record.id}`}>
          {index > 0 && (index === missing.length - 1 ? ' and ' : ', ')}
          <MissingRecord treeId={treeId} record={record} history={histories[index]?.data} />
        </Fragment>
      ))}
      . Put them back first, then try again.
    </>
  )
}

function MissingRecord({
  treeId,
  record,
  history,
}: {
  treeId: string
  record: Conflict
  history: RecordHistoryPage | undefined
}) {
  const latest = history?.changes[0]
  const copy = latest?.after ?? latest?.before
  let name = `a ${RECORD_NOUNS[record.type]} no longer in the tree`
  if (copy && 'names' in copy) name = copiedPersonName(copy.names)
  if (copy && 'title' in copy) name = copy.title ?? name
  // A clear deletes without a change of its own, and a deletion whose copy an owner removed
  // can't be undone, so there may be nothing to link to.
  if (!latest?.before || latest.after) return name
  return (
    <Link
      to="/trees/$treeId/history/$entryId"
      params={{ treeId, entryId: latest.entry.entryId }}
      className={LINK}
    >
      {name}
    </Link>
  )
}
