import { Link } from '@tanstack/react-router'
import { useTree } from '../trees/tree-context.tsx'
import { LINK } from '../ui.tsx'

export const NOTICE_LINK = `inline-flex min-h-11 items-center ${LINK}`

/** To a change just made, which can be undone there, or to all of them if it isn't known. */
export function SeeChange({ entryId }: { entryId: string | undefined }) {
  const { treeId } = useTree().tree
  const words = 'See what changed, or undo it'
  return entryId === undefined ? (
    <Link to="/trees/$treeId/history" params={{ treeId }} className={NOTICE_LINK}>
      {words}
    </Link>
  ) : (
    <Link to="/trees/$treeId/history/$entryId" params={{ treeId, entryId }} className={NOTICE_LINK}>
      {words}
    </Link>
  )
}
