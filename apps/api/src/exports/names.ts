/** The longest tree name kept in a file name, in characters as people see them. */
const MAX_NAME_CHARACTERS = 80

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/** Characters Windows, macOS or Linux refuse in file names, and control characters. */
// eslint-disable-next-line no-control-regex
const UNSAFE = /[/\\:*?"<>|\u0000-\u001f\u007f]/g

/**
 * The export's file name: the tree's name made safe for file systems, then the date in UTC,
 * such as `Fernsby family 2026-12-26.ged`.
 */
export function exportFileName(treeName: string, date: Date): string {
  let name = treeName.replace(UNSAFE, ' ').replace(/\s+/g, ' ')
  name = name.replace(/^[\s.]+|[\s.]+$/g, '')
  const characters = [...graphemes.segment(name)].map((part) => part.segment)
  if (characters.length > MAX_NAME_CHARACTERS) {
    name = characters
      .slice(0, MAX_NAME_CHARACTERS)
      .join('')
      .replace(/[\s.]+$/, '')
  }
  return `${name || 'Family tree'} ${date.toISOString().slice(0, 10)}.ged`
}

/** RFC 5987 encoding: encodeURIComponent leaves these, but the header's syntax doesn't allow them. */
function encodeHeaderValue(value: string): string {
  return encodeURIComponent(value).replace(
    /['()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  )
}

/**
 * A Content-Disposition that saves the download under `fileName`: an ASCII fallback for old
 * clients, and the full name in UTF-8 (RFC 6266).
 */
export function contentDisposition(fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]|["\\]/g, '_')
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeHeaderValue(fileName)}`
}
