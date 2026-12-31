import { textAt } from './bytes.ts'
import type { FileProblem } from './files.ts'
import { readPhotoParts, startsAsPhoto } from './photo-parts.ts'
import type { MediaFormat } from './records.ts'

/*
 * What a file really is, by what it holds rather than its name, and whether a photo holds
 * anything but its picture and the details it may keep (ADR 0015).
 *
 * A photo that passes can still have a damaged picture (photo-parts.ts). A PDF is only
 * recognized: it's kept as it is.
 */

export type CheckedFile =
  | {
      ok: true
      format: Exclude<MediaFormat, 'pdf'>
      /** In pixels as stored, before it's turned the right way up. */
      width: number
      height: number
    }
  | { ok: true; format: 'pdf' }
  | { ok: false; problem: Extract<FileProblem, 'not_supported' | 'hidden_details'> }

/** PDF readers look for the start of the file this far in. */
const PDF_START = 1024

export function checkFile(bytes: Uint8Array): CheckedFile {
  const photo = readPhotoParts(bytes)
  if (!photo) {
    return !startsAsPhoto(bytes) && textAt(bytes, 0, PDF_START).includes('%PDF-')
      ? { ok: true, format: 'pdf' }
      : { ok: false, problem: 'not_supported' }
  }
  if (photo.hidden) return { ok: false, problem: 'hidden_details' }
  const { format, width, height } = photo
  return { ok: true, format, width, height }
}
