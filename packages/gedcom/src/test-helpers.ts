// Helpers shared by the import tests. Only test files import this module.
import { readFileSync } from 'node:fs'
import type { Family, Person, Source } from '@dendrogeny/domain'
import { importGedcom, type ImportedTree } from './import.ts'
import { readGedcom, type GedcomFile } from './read.ts'

/** Predictable UUIDs, so tests can name records. */
export function idMaker(): () => string {
  let next = 0
  return () => uuid(++next)
}

/** The UUID that `idMaker` gives the nth record. */
export function uuid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
}

/**
 * A file with these lines between HEAD and TRLR. HEAD takes lines 1–4 in 5.5.1 and lines 1–3
 * in 7.0, so the first body line is line 5 or line 4.
 */
export function fileFrom(lines: string[], version = '5.5.1'): GedcomFile {
  const head = ['0 HEAD', '1 GEDC', `2 VERS ${version}`]
  if (version !== '7.0') head.push('1 CHAR UTF-8')
  const text = [...head, ...lines, '0 TRLR'].join('\n') + '\n'
  const result = readGedcom(new TextEncoder().encode(text))
  if (!result.ok) throw new Error(result.error)
  return result.file
}

export function imported(lines: string[], version?: string): ImportedTree {
  return importGedcom(fileFrom(lines, version), { newId: idMaker() })
}

export function fixture(name: string): ImportedTree {
  const bytes = readFileSync(new URL(`../../../fixtures/synthetic/${name}`, import.meta.url))
  const result = readGedcom(new Uint8Array(bytes))
  if (!result.ok) throw new Error(result.error)
  return importGedcom(result.file, { newId: idMaker() })
}

export function person(result: ImportedTree, gedcomId: string): Person {
  const found = result.people.find((candidate) => candidate.gedcomId === gedcomId)
  if (!found) throw new Error(`no person ${gedcomId}`)
  return found
}

export function family(result: ImportedTree, gedcomId: string): Family {
  const found = result.families.find((candidate) => candidate.gedcomId === gedcomId)
  if (!found) throw new Error(`no family ${gedcomId}`)
  return found
}

export function source(result: ImportedTree, gedcomId: string): Source {
  const found = result.sources.find((candidate) => candidate.gedcomId === gedcomId)
  if (!found) throw new Error(`no source ${gedcomId}`)
  return found
}

export const idOf = (result: ImportedTree, gedcomId: string): string => person(result, gedcomId).id

export function codes(result: ImportedTree): string[] {
  return result.warnings.map((warning) => warning.code)
}
