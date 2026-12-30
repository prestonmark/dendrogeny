import { z } from 'zod'

/**
 * The name the site shows for someone (#171, ADR 0012), which they set on Your account. Only
 * they see it for now; the header's profile button shows its initials (#172).
 */

/** The longest a display name may be, once trimmed. */
export const MAX_DISPLAY_NAME_LENGTH = 80

/** Line breaks, tabs and other control characters, which a name never needs. */
const CONTROL = /\p{Cc}/u

/** What's wrong with a display name, for the form to explain. Empty is fine: it clears it. */
export type DisplayNameProblem = 'too_long' | 'control_character'

export function displayNameProblem(name: string): DisplayNameProblem | undefined {
  const trimmed = name.trim()
  if (trimmed.length > MAX_DISPLAY_NAME_LENGTH) return 'too_long'
  if (CONTROL.test(trimmed)) return 'control_character'
  return undefined
}

/** A stored display name: trimmed, 1 to 80 characters, with no control characters. */
export const displayNameValueSchema = z
  .string()
  .min(1)
  .max(MAX_DISPLAY_NAME_LENGTH)
  .refine((name) => !CONTROL.test(name), { error: 'control_character' })

/**
 * `PUT /api/me/name`: `{ "name": "…" }`, trimmed. An empty name clears it, so it parses to
 * `{ name: null }`.
 */
export const setDisplayNameRequestSchema = z.strictObject({
  name: z
    .string()
    .trim()
    .max(MAX_DISPLAY_NAME_LENGTH)
    .refine((name) => !CONTROL.test(name), { error: 'control_character' })
    .transform((name) => (name === '' ? null : name)),
})

export type SetDisplayNameRequest = z.infer<typeof setDisplayNameRequestSchema>

/** The answer to setting it: the name as stored, or null once cleared. */
export const displayNameSchema = z.object({ name: displayNameValueSchema.nullable() })

export type DisplayName = z.infer<typeof displayNameSchema>
