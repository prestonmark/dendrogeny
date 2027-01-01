import { Link } from '@tanstack/react-router'
import { PageHeading } from '../shell/page.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { LINK } from '../ui.tsx'

/** For the address of a photo or document the tree doesn't have, or no longer has. */
export function MediaNotFound() {
  const { tree } = useTree()
  return (
    <>
      <PageHeading>Photo or document not found</PageHeading>
      <p className="text-quiet">
        Nothing in this tree has this address. It may have been deleted since.
      </p>
      <Link to="/trees/$treeId" params={{ treeId: tree.treeId }} className={`self-start ${LINK}`}>
        Back to the tree
      </Link>
    </>
  )
}
