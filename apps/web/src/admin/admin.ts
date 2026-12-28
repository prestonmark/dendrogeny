import type { AccountStatus } from '@dendrogeny/domain'
import { useInfiniteQuery, type QueryKey } from '@tanstack/react-query'
import { useEffect } from 'react'
import { ApiError } from '../api.ts'
import { NO_LONGER_ADMIN } from '../members/members.ts'
import { SESSION_ENDED } from '../ui.tsx'

export const adminUsersKey = ['admin', 'users'] as const
export const adminUserKey = (userId: string) => ['admin', 'user', userId] as const
export const userDeletionKey = (userId: string) => ['admin', 'user-deletion', userId] as const
export const adminTreesKey = ['admin', 'trees'] as const
export const adminTreeKey = (treeId: string) => ['admin', 'tree', treeId] as const

export const STATUS_NAMES: Record<AccountStatus, string> = {
  invited: 'Invited',
  joined: 'Joined',
  sign_in_off: 'Sign-in off',
}

const DAY = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' })

/** A stored time as a day, such as "December 27, 2026". */
export const formatDay = (iso: string) => DAY.format(new Date(iso))

/** "1 tree", "2 trees". */
export function count(n: number, one: string, many = `${one}s`) {
  return `${String(n)} ${n === 1 ? one : many}`
}

export const isNotFound = (error: unknown) => error instanceof ApiError && error.status === 404

/** Words for a failed admin call: the session, the admin role, a known code, else `otherwise`. */
export function adminFailure(
  error: unknown,
  { codes = {}, otherwise }: { codes?: Record<string, string>; otherwise: string },
): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return SESSION_ENDED
    const known = error.code === undefined ? undefined : codes[error.code]
    if (known !== undefined) return known
    if (error.status === 403) return NO_LONGER_ADMIN
  }
  return otherwise
}

/** How a list for the admin is read: one page, by the cursor the last page gave. */
type PageReader<T> = (cursor: string | undefined) => Promise<{ items: T[]; nextCursor?: string }>

/**
 * Every page of a list, read one after another as soon as the list opens (#125). The site
 * has tens to hundreds of accounts and trees, so it's a handful of requests, and the search
 * then runs in the browser.
 */
export function useAllPages<T>(queryKey: QueryKey, read: PageReader<T>) {
  const query = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }) => read(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor,
  })
  const { hasNextPage, isFetchingNextPage, isError, fetchNextPage } = query
  // A page can arrive before the flags above are seen to change, so the count of pages read
  // so far is what moves this on to the next.
  const pagesRead = query.data?.pages.length ?? 0
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && !isError) void fetchNextPage()
  }, [pagesRead, hasNextPage, isFetchingNextPage, isError, fetchNextPage])

  const done = query.data !== undefined && !hasNextPage
  return {
    items: done ? query.data.pages.flatMap((page) => page.items) : undefined,
    isError,
    error: query.error,
    retry: () => {
      void (query.isFetchNextPageError ? fetchNextPage() : query.refetch())
    },
  }
}
