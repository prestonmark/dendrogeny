import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'

// Runs the command as `pnpm gedcom-report` would, in a separate Node process.

const SCRIPT = fileURLToPath(new URL('./report.ts', import.meta.url))
const FIXTURE = fileURLToPath(
  new URL('../../../fixtures/synthetic/sample-family-5.5.1.ged', import.meta.url),
)

function run(args: string[], env: Record<string, string> = {}) {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
  })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

const temporary = mkdtempSync(path.join(tmpdir(), 'gedcom-report-'))
afterAll(() => {
  rmSync(temporary, { recursive: true, force: true })
})

describe('pnpm gedcom-report', () => {
  it('prints the report for a file', () => {
    const { status, stdout } = run([FIXTURE])
    expect(status).toBe(0)
    expect(stdout).toContain('GEDCOM version: 5.5.1')
    expect(stdout).toMatch(/INDI\s+40/)
  })

  it('also imports the file and prints the import report', () => {
    const { stdout } = run([FIXTURE])
    expect(stdout).toContain('Import')
    expect(stdout).toMatch(/People\s+40/)
    expect(stdout).toMatch(/text-only-citation\s+1\s+line 286/)
  })

  it('reads a relative path from the folder pnpm was started in', () => {
    const { status } = run([path.basename(FIXTURE)], { INIT_CWD: path.dirname(FIXTURE) })
    expect(status).toBe(0)
  })

  it('prints usage and fails without a path', () => {
    const { status, stderr } = run([])
    expect(status).toBe(1)
    expect(stderr).toContain('Usage: pnpm gedcom-report <path to .ged file>')
  })

  it('prints usage for --help', () => {
    const { status, stdout } = run(['--help'])
    expect(status).toBe(0)
    expect(stdout).toContain('Usage: pnpm gedcom-report')
  })

  it("fails without repeating the path when the file can't be opened", () => {
    const missing = path.join(temporary, 'Surnameish family tree.ged')
    const { status, stdout, stderr } = run([missing])
    expect(status).toBe(1)
    expect(stderr).toContain("Couldn't open the file")
    expect(stdout + stderr).not.toContain('Surnameish')
  })

  it("explains a file it can't read and fails", () => {
    const ansel = path.join(temporary, 'old.ged')
    writeFileSync(ansel, '0 HEAD\n1 GEDC\n2 VERS 5.5.1\n1 CHAR ANSEL\n0 TRLR\n')
    const { status, stdout } = run([ansel])
    expect(status).toBe(1)
    expect(stdout).toContain('ANSEL')
  })
})
