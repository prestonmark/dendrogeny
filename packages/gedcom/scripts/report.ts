// Reports on a GEDCOM file without showing what's in it, so the owner can check a real family
// tree locally and share the result. The file is only read: never copied, changed or uploaded.
// Run with: pnpm gedcom-report <path to .ged file>
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { formatGedcomReport, readGedcom, summariseGedcom } from '../src/index.ts'

const USAGE = `Usage: pnpm gedcom-report <path to .ged file>

Prints counts, tag names, line numbers and the exporting program for a GEDCOM file,
and nothing about the people in it. The file is only read, never copied or changed.`

function main(args: string[]): number {
  if (args.includes('--help') || args.includes('-h')) {
    console.log(USAGE)
    return 0
  }
  const [file] = args
  if (args.length !== 1 || file === undefined) {
    console.error(USAGE)
    return 1
  }

  // pnpm runs scripts from the repository folder; INIT_CWD is where the command was typed.
  const location = path.resolve(process.env.INIT_CWD ?? process.cwd(), file)
  let bytes: Uint8Array
  try {
    bytes = new Uint8Array(readFileSync(location))
  } catch {
    // Node's own message repeats the path, which often holds a family name.
    console.error("Couldn't open the file. Check the path and that you can read it.")
    return 1
  }

  const summary = summariseGedcom(readGedcom(bytes))
  console.log(formatGedcomReport(summary))
  return summary.readable ? 0 : 1
}

process.exitCode = main(process.argv.slice(2))
