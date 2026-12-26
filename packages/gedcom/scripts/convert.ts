// Imports a GEDCOM file as Dendrogeny would and writes it out again as GEDCOM 5.5.1, so the
// export can be checked in other genealogy programs. It prints counts only, and never replaces
// a file. Run with: pnpm gedcom-convert <input .ged file> <output .ged file>
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { importGedcom, readGedcom, writeGedcom } from '../src/index.ts'

const USAGE = `Usage: pnpm gedcom-convert <input .ged file> <output .ged file>

Imports a GEDCOM file as Dendrogeny would and writes it out again as GEDCOM 5.5.1,
to open in other genealogy programs. Prints counts only. Never replaces a file.
Keep real family files outside the repository.`

function main(args: string[]): number {
  if (args.includes('--help') || args.includes('-h')) {
    console.log(USAGE)
    return 0
  }
  const [input, output] = args
  if (args.length !== 2 || input === undefined || output === undefined) {
    console.error(USAGE)
    return 1
  }

  // pnpm runs scripts from the repository folder; INIT_CWD is where the command was typed.
  const folder = process.env.INIT_CWD ?? process.cwd()
  let bytes: Uint8Array
  try {
    bytes = new Uint8Array(readFileSync(path.resolve(folder, input)))
  } catch {
    // Node's own message repeats the path, which often holds a family name.
    console.error("Couldn't open the file. Check the path and that you can read it.")
    return 1
  }

  const result = readGedcom(bytes)
  if (!result.ok) {
    console.error(`Couldn't read the file as GEDCOM (${result.error}).`)
    return 1
  }
  const tree = importGedcom(result.file, { newId: () => crypto.randomUUID() })

  try {
    writeFileSync(path.resolve(folder, output), writeGedcom(tree), { flag: 'wx' })
  } catch (error) {
    const exists = error instanceof Error && 'code' in error && error.code === 'EEXIST'
    console.error(
      exists
        ? 'The output file already exists. Choose a new name: nothing was written.'
        : "Couldn't write the output file. Check the folder exists and that you can write to it.",
    )
    return 1
  }

  const count = (n: number, one: string, many: string) => `${String(n)} ${n === 1 ? one : many}`
  console.log(
    `Wrote ${count(tree.people.length, 'person', 'people')}, ` +
      `${count(tree.families.length, 'family', 'families')} and ` +
      `${count(tree.sources.length, 'source', 'sources')} as GEDCOM 5.5.1.`,
  )
  if (tree.warnings.length > 0) {
    console.log(
      `The import gave ${count(tree.warnings.length, 'warning', 'warnings')}: run pnpm gedcom-report for details.`,
    )
  }
  return 0
}

process.exitCode = main(process.argv.slice(2))
