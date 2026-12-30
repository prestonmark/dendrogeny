import type { NameRepository } from './repository.ts'

/** An in-memory store of display names, for tests, keyed by user ID. */
export function createMemoryNameRepository(
  initial: Record<string, string> = {},
): NameRepository & { names: Map<string, string> } {
  const names = new Map(Object.entries(initial))
  return {
    names,
    getName: (userId) => Promise.resolve(names.get(userId)),
    setName(userId, name) {
      if (name === null) names.delete(userId)
      else names.set(userId, name)
      return Promise.resolve()
    },
  }
}
