import { hasAtLeastRole, type Role } from '@dendrogeny/domain'
import type { Context, MiddlewareHandler } from 'hono'
import { z } from 'zod'
import type { Membership, MembershipRepository } from '../members/repository.ts'
import type { SignInRepository } from '../sign-in/repository.ts'
import { isAdmin } from './groups.ts'

/** Values the auth middleware adds to the request context. */
export interface AuthVariables {
  /** The caller's Cognito user ID (`sub`). Linked Google sign-ins share it. */
  userId: string
  /**
   * Whether the caller is the site's admin (ADR 0012), from the token's groups. It opens the
   * routes under /api/admin and nothing else: tree routes still need a membership.
   */
  isAdmin: boolean
  /** The caller's membership of the tree in the path. Set by requireRole. */
  membership: Membership
}

export interface AuthEnv {
  Variables: AuthVariables
}

/**
 * Returns the verified token's claims for a request. In Lambda they come from API Gateway's
 * JWT authorizer (see lambda.ts), which has already checked the signature, issuer, audience
 * and expiry.
 */
export type ClaimsReader = (c: Context) => unknown

/**
 * Only access tokens are accepted. They carry the user ID but no email or name, so the API
 * never handles personal details from the token. API Gateway's audience check also lets ID
 * tokens through, so token_use is checked here.
 */
const accessTokenClaimsSchema = z.object({
  sub: z.string().min(1),
  token_use: z.literal('access'),
})

export interface AuthOptions {
  memberships: MembershipRepository
  /** Accounts whose sign-in the admin has turned off, refused even with a valid token. */
  signIns: SignInRepository
  getClaims: ClaimsReader
}

export function createAuth({ memberships, signIns, getClaims }: AuthOptions) {
  const authenticate: MiddlewareHandler<AuthEnv> = async (c, next) => {
    const claims = accessTokenClaimsSchema.safeParse(getClaims(c))
    if (!claims.success) {
      // Never log the claims themselves: an ID token's include the email address.
      console.warn(JSON.stringify({ level: 'warn', event: 'unauthenticated' }))
      return c.json({ error: 'unauthenticated' }, 401)
    }
    const userId = claims.data.sub
    // Cognito can't revoke an access token already issued, so the API refuses it itself
    // (ADR 0012). A failed read throws, and the request fails rather than getting through.
    if (await signIns.isSignInOff(userId)) {
      console.warn(JSON.stringify({ level: 'warn', event: 'sign_in_off', userId }))
      return c.json({ error: 'sign_in_off' }, 403)
    }
    c.set('userId', userId)
    c.set('isAdmin', isAdmin(getClaims(c)))
    await next()
  }

  /** For routes under /api/admin: the caller must be in the admins group. */
  const requireAdmin: MiddlewareHandler<AuthEnv> = async (c, next) => {
    if (!c.var.isAdmin) {
      const userId = c.var.userId
      console.warn(JSON.stringify({ level: 'warn', event: 'forbidden', userId, required: 'admin' }))
      return c.json({ error: 'forbidden' }, 403)
    }
    await next()
  }

  /** For routes under /api/trees/:treeId: the caller must hold at least `required` there. */
  function requireRole(required: Role): MiddlewareHandler<AuthEnv> {
    return async (c, next) => {
      const treeId = c.req.param('treeId')
      const userId = c.var.userId
      const membership = treeId ? await memberships.getMembership(treeId, userId) : undefined
      if (!membership || !hasAtLeastRole(membership.role, required)) {
        console.warn(
          JSON.stringify({ level: 'warn', event: 'forbidden', treeId, userId, required }),
        )
        return c.json({ error: 'forbidden' }, 403)
      }
      c.set('membership', membership)
      await next()
    }
  }

  return { authenticate, requireAdmin, requireRole }
}
