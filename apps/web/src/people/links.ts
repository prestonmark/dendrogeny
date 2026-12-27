import type { Me, TreeSummary } from '@dendrogeny/domain'
import type { QueryClient } from '@tanstack/react-query'
import { meKey } from '../shell/queries.ts'

export type LinkField = 'personId' | 'homePersonId'

/** Keeps a new link in the cached memberships, so every page sees it at once. */
export function storeLink(
  queryClient: QueryClient,
  treeId: string,
  link: LinkField,
  personId: string | null,
): void {
  queryClient.setQueryData<Me>(
    meKey,
    (me) =>
      me && {
        ...me,
        trees: me.trees.map((each) =>
          each.treeId === treeId ? relinked(each, link, personId) : each,
        ),
      },
  )
}

/** The membership with one of its links set, or left out when cleared. */
function relinked(tree: TreeSummary, link: LinkField, personId: string | null): TreeSummary {
  const links = { homePersonId: tree.homePersonId, personId: tree.personId, [link]: personId }
  return {
    treeId: tree.treeId,
    name: tree.name,
    role: tree.role,
    ...(links.homePersonId && { homePersonId: links.homePersonId }),
    ...(links.personId && { personId: links.personId }),
  }
}
