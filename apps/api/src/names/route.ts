import { setDisplayNameRequestSchema, type DisplayName } from '@dendrogeny/domain'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { AccountDirectory } from '../accounts/directory.ts'
import type { AuthEnv } from '../auth/middleware.ts'
import type { NameRepository } from './repository.ts'

/** `{ "name": "…" }` with at most 80 characters, each up to 4 bytes, and room to spare. */
const MAX_BODY_BYTES = 1_000

/**
 * `PUT /me/name` (#171): the signed-in person sets or clears their own display name, which
 * `GET /api/me` then shows. Never logged, not even its length.
 */
export function nameRoutes(names: NameRepository) {
  const routes = new Hono<AuthEnv>()
  const limit = bodyLimit({
    maxSize: MAX_BODY_BYTES,
    onError: (c) => c.json({ error: 'request_too_large' }, 413),
  })

  routes.put('/me/name', limit, async (c) => {
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: 'invalid_request', issues: [{ path: [], code: 'invalid_json' }] }, 400)
    }
    const parsed = setDisplayNameRequestSchema.safeParse(body)
    if (!parsed.success) {
      const issues = parsed.error.issues.map((issue) => ({
        path: issue.path.filter((part) => typeof part !== 'symbol'),
        code: issue.code,
      }))
      return c.json({ error: 'invalid_request', issues }, 400)
    }
    const { name } = parsed.data
    await names.setName(c.var.userId, name)
    console.info(
      JSON.stringify({
        level: 'info',
        event: name === null ? 'display_name_cleared' : 'display_name_set',
        userId: c.var.userId,
      }),
    )
    const answer: DisplayName = { name }
    return c.json(answer)
  })

  return routes
}

/**
 * The account directory, but deleting an account removes its display name first (ADR 0012),
 * whichever route deletes it. If deleting the account then fails, the name has still gone.
 */
export function forgettingNames(
  accounts: AccountDirectory,
  names: NameRepository,
): AccountDirectory {
  // Each call goes to the directory when it's made, so nothing here holds a stale method.
  return {
    emailOf: (userId) => accounts.emailOf(userId),
    async deleteAccount(userId) {
      await names.setName(userId, null)
      await accounts.deleteAccount(userId)
    },
    findByEmail: (email) => accounts.findByEmail(email),
    createAccount: (email) => accounts.createAccount(email),
    listAccounts: (options) => accounts.listAccounts(options),
    getAccount: (userId) => accounts.getAccount(userId),
    setSignIn: (userId, enabled) => accounts.setSignIn(userId, enabled),
    isAdmin: (userId) => accounts.isAdmin(userId),
  }
}
