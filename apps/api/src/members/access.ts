import type { Context, MiddlewareHandler } from 'hono'
import type { AuthEnv } from '../auth/middleware.ts'

/**
 * Who manages a tree's members through a set of routes (ADR 0012): its owners, under
 * `/trees/:treeId`, or the site's admin, under `/admin/trees/:treeId`. The routes share their
 * handlers and rules either way; only the path, the check and the logging differ.
 */
export interface MemberAccess {
  /** The tree's path, with a `:treeId` parameter. */
  prefix: string
  /** Lets the caller act on the tree: an owner's role, or, for the admin, that it exists. */
  guard: MiddlewareHandler<AuthEnv>
  /** The admin acts: no owner check on them, and each action is logged as theirs. */
  admin?: boolean
}

/** A parameter of the matched path, which a route built from a prefix can't type as present. */
export function pathParam(c: Context<AuthEnv>, name: string): string {
  const value = c.req.param(name)
  if (value === undefined) throw new Error(`The route has no :${name}`)
  return value
}
