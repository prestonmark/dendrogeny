/** Where the app was opened, kept in sessionStorage while the person signs in. */
export const RETURN_PATH_KEY = 'dendrogeny:return-to'

const MAX_LENGTH = 2048

/**
 * The path to go back to after signing in, or undefined when the value isn't a path on this
 * site. Only this site's scripts can write sessionStorage, but checking means a bad value can
 * never send anyone elsewhere.
 */
export function safeReturnPath(value: string | null): string | undefined {
  if (value === null || value.length === 0 || value.length > MAX_LENGTH) return undefined
  // One slash, then anything but a second slash or a backslash, which some browsers treat as
  // a slash and so as another host.
  if (!/^\/(?![/\\])/.test(value)) return undefined
  if (value.startsWith('/auth/callback')) return undefined
  return value
}
