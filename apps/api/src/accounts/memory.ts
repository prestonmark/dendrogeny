import type { AccountDirectory } from './directory.ts'

/** An in-memory directory, for tests and the local server, that remembers what it deleted. */
export function createMemoryAccountDirectory(
  emails: Record<string, string> = {},
): AccountDirectory & { deleted: string[] } {
  const accounts = new Map(Object.entries(emails))
  const deleted: string[] = []
  return {
    deleted,
    emailOf: (userId) => Promise.resolve(accounts.get(userId)),
    deleteAccount(userId) {
      accounts.delete(userId)
      if (!deleted.includes(userId)) deleted.push(userId)
      return Promise.resolve()
    },
  }
}
