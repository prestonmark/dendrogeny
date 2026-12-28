import type { Member, Role } from '@dendrogeny/domain'
import { useQuery, type QueryClient, type QueryKey } from '@tanstack/react-query'
import { ApiError, type MemberScope } from '../api.ts'
import { useServices, useSession } from '../shell/services.tsx'
import { SESSION_ENDED } from '../ui.tsx'

export const membersKey = (treeId: string) => ['members', treeId] as const

/** The tree's members, for an owner (ADR 0012). */
export function useMembers(treeId: string, enabled = true) {
  const { api } = useServices()
  const { user } = useSession()
  return useQuery({
    queryKey: membersKey(treeId),
    queryFn: () => api.fetchMembers(user.accessToken, treeId),
    enabled,
  })
}

export const ROLE_NAMES: Record<Role, string> = {
  owner: 'Owner',
  editor: 'Editor',
  viewer: 'Viewer',
}

/** Such as "an owner", to follow "is now". */
export const ROLE_WITH_ARTICLE: Record<Role, string> = {
  owner: 'an owner',
  editor: 'an editor',
  viewer: 'a viewer',
}

/** How a member is named on the page: their email, or words for one without. */
export function memberName(member: Pick<Member, 'email'>): string {
  return member.email ?? 'this member'
}

/** The same, to start a sentence. Addresses are left as they are. */
export function memberNameFirst(member: Pick<Member, 'email'>): string {
  return member.email ?? 'This member'
}

export const NO_LONGER_OWNER = "You're no longer an owner of this tree."
export const NO_LONGER_ADMIN = "You're no longer the site's admin."

/**
 * A tree's member list and whose routes change it: its owners', on the Members page (#119),
 * or the site admin's, on the admin's page for the tree (#125).
 */
export interface MemberContext {
  tree: { treeId: string; name: string }
  scope: MemberScope
  /** The query holding the list, read again after each change. */
  queryKey: QueryKey
  /** Changes the list held in that query, before it's read again. */
  update: (queryClient: QueryClient, change: (members: Member[]) => Member[]) => void
  /** The caller, who can't remove themselves here. */
  youId: string | undefined
  /** Whether each member links to their account's page, for the admin. */
  linkToUser: boolean
}
export const INVITATION_LIMIT =
  'This tree has sent 20 invitations today, the most for one day. Try again tomorrow.'

/** Words for a failed member call, by the API's error code, else `otherwise`. */
export function memberFailure(
  error: unknown,
  {
    codes = {},
    otherwise,
    scope = 'owner',
  }: { codes?: Record<string, string>; otherwise: string; scope?: MemberScope },
): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return SESSION_ENDED
    const known = error.code === undefined ? undefined : codes[error.code]
    if (known !== undefined) return known
    if (error.status === 403) return scope === 'admin' ? NO_LONGER_ADMIN : NO_LONGER_OWNER
  }
  return otherwise
}

/** Whether the API answered with this error code. */
export const isCode = (error: unknown, code: string) =>
  error instanceof ApiError && error.code === code

/** A native modal dialog's look (ADR 0010), as the person page's Delete uses. */
export const DIALOG =
  'fixed inset-0 m-auto h-fit max-h-[calc(100%-2rem)] w-[min(34rem,calc(100%-2rem))] overflow-y-auto rounded-2xl border border-line bg-surface p-6 text-ink shadow-xl backdrop:bg-page/80'
