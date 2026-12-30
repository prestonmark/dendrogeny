import {
  HISTORY_PAGE_SIZE,
  type HistoryActor,
  type HistoryEntry,
  type HistoryPage,
} from '@dendrogeny/domain'
import { Hono, type Context } from 'hono'
import { z } from 'zod'
import type { AuthEnv, createAuth } from '../auth/middleware.ts'
import type { MembershipRepository } from '../members/repository.ts'
import type { NameRepository } from '../names/repository.ts'
import { InvalidCursorError } from '../paging.ts'
import type { HistoryRepository, StoredHistoryEntry } from './repository.ts'

export interface HistoryRouteDependencies {
  history: HistoryRepository
  memberships: MembershipRepository
  names: NameRepository
}

/**
 * A tree's history, for any member (ADR 0014): who changed which records, and when. Names are
 * put to user IDs as it's read, so a member's name now shows on all their entries, and anyone
 * no longer a member shows as a former member.
 */
export function historyRoutes(
  { history, memberships, names }: HistoryRouteDependencies,
  auth: ReturnType<typeof createAuth>,
) {
  const routes = new Hono<AuthEnv>()

  /** Who made each entry, as the caller may see them. */
  async function shown(c: Context<AuthEnv>, entries: StoredHistoryEntry[]) {
    const treeId = c.req.param('treeId') ?? ''
    const caller = c.var.userId
    const isOwner = c.var.membership.role === 'owner'
    const members = new Map((await memberships.listMembers(treeId)).map((m) => [m.userId, m]))
    const makers = [...new Set(entries.map((entry) => entry.userId))].filter((userId) =>
      members.has(userId),
    )
    const named = new Map(
      await Promise.all(
        makers.map(async (userId) => [userId, await names.getName(userId)] as const),
      ),
    )

    const actorOf = (userId: string): HistoryActor => {
      const member = members.get(userId)
      if (!member) return { kind: 'former' }
      const name = named.get(userId)
      return {
        kind: 'member',
        ...(name !== undefined && { name }),
        ...(isOwner && member.email !== undefined && { email: member.email }),
        ...(userId === caller && { you: true as const }),
      }
    }
    return entries.map(({ userId, ...entry }): HistoryEntry => ({ ...entry, by: actorOf(userId) }))
  }

  routes.get('/trees/:treeId/history', auth.requireRole('viewer'), async (c) => {
    const cursor = c.req.query('cursor')
    let page: Awaited<ReturnType<HistoryRepository['list']>>
    try {
      page = await history.list(c.req.param('treeId'), {
        ...(cursor !== undefined && { cursor }),
        limit: HISTORY_PAGE_SIZE,
      })
    } catch (error) {
      if (error instanceof InvalidCursorError) {
        return c.json(
          { error: 'invalid_request', issues: [{ path: ['cursor'], code: 'invalid_cursor' }] },
          400,
        )
      }
      throw error
    }
    const body: HistoryPage = {
      entries: await shown(c, page.entries),
      ...(page.nextCursor !== undefined && { nextCursor: page.nextCursor }),
    }
    return c.json(body)
  })

  routes.get('/trees/:treeId/history/:entryId', auth.requireRole('viewer'), async (c) => {
    const entryId = c.req.param('entryId')
    if (!z.uuid().safeParse(entryId).success) {
      // Names the field, never echoing the value (ADR 0009).
      return c.json(
        { error: 'invalid_request', issues: [{ path: ['entryId'], code: 'invalid_format' }] },
        400,
      )
    }
    // Another tree's entry isn't under this tree's key, so it is simply not found.
    const entry = await history.get(c.req.param('treeId'), entryId)
    if (!entry) return c.json({ error: 'not_found' }, 404)
    const [shownEntry] = await shown(c, [entry])
    return c.json(shownEntry)
  })

  return routes
}
