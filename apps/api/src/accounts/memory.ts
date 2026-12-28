import { randomUUID } from 'node:crypto'
import { InvalidCursorError } from '../paging.ts'
import type { Account, AccountDirectory } from './directory.ts'

/**
 * An in-memory directory, for tests and the local server, keyed by user ID, that remembers
 * what it created and deleted. Accounts are listed in the order they were added; a user ID in
 * `disabled` has sign-in turned off.
 */
export function createMemoryAccountDirectory(
  emails: Record<string, string> = {},
  now: () => Date = () => new Date(),
): AccountDirectory & { created: string[]; deleted: string[]; disabled: Set<string> } {
  const accounts = new Map(
    Object.entries(emails).map(([userId, email]) => [userId, { email, createdAt: now() }]),
  )
  const created: string[] = []
  const deleted: string[] = []
  const disabled = new Set<string>()
  const toAccount = (userId: string): Account | undefined => {
    const account = accounts.get(userId)
    return (
      account && {
        userId,
        email: account.email,
        createdAt: account.createdAt.toISOString(),
        enabled: !disabled.has(userId),
      }
    )
  }
  return {
    created,
    deleted,
    disabled,
    emailOf: (userId) => Promise.resolve(accounts.get(userId)?.email),
    deleteAccount(userId) {
      accounts.delete(userId)
      if (!deleted.includes(userId)) deleted.push(userId)
      return Promise.resolve()
    },
    findByEmail(email) {
      const found = [...accounts].find(([, account]) => account.email === email)
      return Promise.resolve(found?.[0])
    },
    createAccount(email) {
      const userId = randomUUID()
      accounts.set(userId, { email, createdAt: now() })
      created.push(userId)
      return Promise.resolve(userId)
    },
    listAccounts({ cursor, limit }) {
      // The cursor is where the page starts, as a count.
      const start = cursor === undefined ? 0 : Number(cursor)
      if (
        !Number.isInteger(start) ||
        start < 0 ||
        (cursor !== undefined && !/^\d+$/.test(cursor))
      ) {
        return Promise.reject(new InvalidCursorError())
      }
      const ids = [...accounts.keys()]
      const page = ids.slice(start, start + limit)
      const next = start + limit
      return Promise.resolve({
        accounts: page.flatMap((userId) => toAccount(userId) ?? []),
        ...(next < ids.length && { nextCursor: String(next) }),
      })
    },
    getAccount: (userId) => Promise.resolve(toAccount(userId)),
  }
}
