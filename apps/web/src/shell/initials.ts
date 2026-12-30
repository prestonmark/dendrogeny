/** A letter or digit in any script. */
const LETTER = /[\p{L}\p{N}]/u

/** The first letter or digit in some text, in capitals, if it has one. */
function firstLetter(text: string): string | undefined {
  return LETTER.exec(text.normalize('NFC'))?.[0].toLocaleUpperCase()
}

/**
 * What the header's profile button shows (#172): the first letters of the display name's
 * first and last words (#171), or the first letter of the email's local part until a name is
 * set. Words with no letter or digit, such as a dash, are skipped. Undefined when there's
 * neither, and the button shows a person instead.
 */
export function initialsOf({ name, email }: { name?: string; email?: string }): string | undefined {
  const letters = (name ?? '')
    .split(/\s+/u)
    .map(firstLetter)
    .filter((letter) => letter !== undefined)
  const first = letters.at(0)
  const last = letters.length > 1 ? letters.at(-1) : undefined
  if (first !== undefined) return `${first}${last ?? ''}`
  return firstLetter(email?.split('@')[0] ?? '')
}
