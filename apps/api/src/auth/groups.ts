import { z } from 'zod'

/** The Cognito group of the site's admins (ADR 0012), which only `pnpm admin` grants. */
export const ADMIN_GROUP = 'admins'

const claimsSchema = z.object({ 'cognito:groups': z.unknown() })
const listSchema = z.array(z.string())

/**
 * The caller's Cognito groups, from the verified access token's `cognito:groups` claim.
 * API Gateway's JWT authorizer hands a list claim on as one string, such as "[admins]" or
 * "[admins others]"; a token's own claims hold a list. Anything else reads as no groups.
 */
export function readGroups(claims: unknown): string[] {
  const parsed = claimsSchema.safeParse(claims)
  if (!parsed.success) return []
  const groups = parsed.data['cognito:groups']
  if (typeof groups === 'string') {
    const inner = groups.startsWith('[') && groups.endsWith(']') ? groups.slice(1, -1) : groups
    return inner.split(/\s+/).filter((group) => group !== '')
  }
  const list = listSchema.safeParse(groups)
  return list.success ? list.data : []
}

/** Whether the verified claims put the caller in the admins group. */
export function isAdmin(claims: unknown): boolean {
  return readGroups(claims).includes(ADMIN_GROUP)
}
