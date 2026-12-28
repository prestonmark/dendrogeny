import type { SignInRepository } from './repository.ts'

/** An in-memory sign-in store, for tests: the user IDs in `off` have sign-in turned off. */
export function createMemorySignInRepository(
  initiallyOff: Iterable<string> = [],
): SignInRepository & { off: Set<string> } {
  const off = new Set(initiallyOff)
  return {
    off,
    isSignInOff: (userId) => Promise.resolve(off.has(userId)),
    turnOff(userId) {
      off.add(userId)
      return Promise.resolve()
    },
    turnOn(userId) {
      off.delete(userId)
      return Promise.resolve()
    },
  }
}
