import type { Member, Role } from '@dendrogeny/domain'
import { useQuery } from '@tanstack/react-query'
import { ApiError } from '../api.ts'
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
export const INVITATION_LIMIT =
  'This tree has sent 20 invitations today, the most for one day. Try again tomorrow.'

/** Words for a failed member call, by the API's error code, else `otherwise`. */
export function memberFailure(
  error: unknown,
  { codes = {}, otherwise }: { codes?: Record<string, string>; otherwise: string },
): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return SESSION_ENDED
    const known = error.code === undefined ? undefined : codes[error.code]
    if (known !== undefined) return known
    if (error.status === 403) return NO_LONGER_OWNER
  }
  return otherwise
}

/** Whether the API answered with this error code. */
export const isCode = (error: unknown, code: string) =>
  error instanceof ApiError && error.code === code

/** A native modal dialog's look (ADR 0010), as the person page's Delete uses. */
export const DIALOG =
  'fixed inset-0 m-auto h-fit max-h-[calc(100%-2rem)] w-[min(34rem,calc(100%-2rem))] overflow-y-auto rounded-2xl border border-line bg-surface p-6 text-ink shadow-xl backdrop:bg-page/80'
