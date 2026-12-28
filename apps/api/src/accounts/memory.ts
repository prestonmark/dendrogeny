import { randomUUID } from 'node:crypto'
import type { AccountDirectory } from './directory.ts'

/**
 * An in-memory directory, for tests and the local server, keyed by user ID, that remembers
 * what it created and deleted.
 */
export function createMemoryAccountDirectory(
  emails: Record<string, string> = {},
): AccountDirectory & { created: string[]; deleted: string[] } {
  const accounts = new Map(Object.entries(emails))
  const created: string[] = []
  const deleted: string[] = []
  return {
    created,
    deleted,
    emailOf: (userId) => Promise.resolve(accounts.get(userId)),
    deleteAccount(userId) {
      accounts.delete(userId)
      if (!deleted.includes(userId)) deleted.push(userId)
      return Promise.resolve()
    },
    findByEmail(email) {
      const found = [...accounts].find(([, address]) => address === email)
      return Promise.resolve(found?.[0])
    },
    createAccount(email) {
      const userId = randomUUID()
      accounts.set(userId, email)
      created.push(userId)
      return Promise.resolve(userId)
    },
  }
}
