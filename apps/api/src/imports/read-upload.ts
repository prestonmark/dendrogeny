import { readGedcom, type GedcomFile } from '@dendrogeny/gedcom'
import { ImportFailed } from './failures.ts'

/** Reads an uploaded file's lines, or fails the import with a code for what's wrong with it. */
export function readUpload(bytes: Uint8Array): GedcomFile {
  const read = readGedcom(bytes)
  if (read.ok) return read.file
  throw new ImportFailed(
    read.error === 'unsupported-encoding' ? 'unsupported_encoding' : 'unreadable_file',
  )
}
