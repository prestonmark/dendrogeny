import { hasAtLeastRole, type Role } from '@dendrogeny/domain'

/**
 * Every kind of caller a tree route must be tested with (CLAUDE.md): each role, someone signed
 * in but not a member, a member of another tree, the site's admin, and someone not signed in.
 */
export const CALLERS = [
  'owner',
  'editor',
  'viewer',
  'nonMember',
  'otherTreeMember',
  'admin',
  'signedOut',
] as const

export type Caller = (typeof CALLERS)[number]
export type SignedInCaller = Exclude<Caller, 'signedOut'>

/**
 * The status each caller should get from a route that needs `required`, for `it.each`.
 * Members with enough access get `allowed`; everyone else is refused.
 */
export function accessCases(required: Role, allowed = 200): [Caller, number][] {
  return CALLERS.map((caller): [Caller, number] => {
    switch (caller) {
      case 'signedOut':
        return [caller, 401]
      // The site's admin is in no tree, and never counts as a member of one (ADR 0012).
      case 'nonMember':
      case 'otherTreeMember':
      case 'admin':
        return [caller, 403]
      default:
        return [caller, hasAtLeastRole(caller, required) ? allowed : 403]
    }
  })
}
