import { z } from 'zod'

/** Roles a member can hold in a tree, ordered from least to most access. */
export const ROLES = ['viewer', 'editor', 'owner'] as const

export const roleSchema = z.enum(ROLES)

export type Role = z.infer<typeof roleSchema>

/** True when `actual` grants at least the access that `required` needs. */
export function hasAtLeastRole(actual: Role, required: Role): boolean {
  return ROLES.indexOf(actual) >= ROLES.indexOf(required)
}
