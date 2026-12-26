import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { readGedcom } from '../src/read.ts'

// Runs the command as `pnpm gedcom-convert` would, in a separate Node process.

const SCRIPT = fileURLToPath(new URL('./convert.ts', import.meta.url))
const FIXTURE = fileURLToPath(
  new URL('../../../fixtures/synthetic/sample-family-7.0.ged', import.meta.url),
)

function run(args: string[], env: Record<string, string> = {}) {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
  })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

const temporary = mkdtempSync(path.join(tmpdir(), 'gedcom-convert-'))
afterAll(() => {
  rmSync(temporary, { recursive: true, force: true })
})

describe('pnpm gedcom-convert', () => {
  it('imports a file and writes it out again as GEDCOM 5.5.1', () => {
    const output = path.join(temporary, 'Surnameish converted.ged')
    const { status, stdout } = run([FIXTURE, output])
    expect(status).toBe(0)
    expect(stdout).toContain('Wrote 10 people, 5 families and 1 source as GEDCOM 5.5.1.')
    expect(stdout).not.toContain('Surnameish')
    const result = readGedcom(new Uint8Array(readFileSync(output)))
    expect(result).toMatchObject({ ok: true, file: { version: '5.5.1' } })
  })

  it('reads and writes relative paths from the folder pnpm was started in', () => {
    const { status } = run([FIXTURE, 'relative.ged'], { INIT_CWD: temporary })
    expect(status).toBe(0)
    expect(existsSync(path.join(temporary, 'relative.ged'))).toBe(true)
  })

  it('refuses to replace a file that exists', () => {
    const output = path.join(temporary, 'Surnameish existing.ged')
    writeFileSync(output, 'keep me')
    const { status, stdout, stderr } = run([FIXTURE, output])
    expect(status).toBe(1)
    expect(stderr).toContain('already exists')
    expect(stdout + stderr).not.toContain('Surnameish')
    expect(readFileSync(output, 'utf8')).toBe('keep me')
  })

  it("fails without repeating the path when the input can't be opened", () => {
    const missing = path.join(temporary, 'Surnameish family tree.ged')
    const { status, stdout, stderr } = run([missing, path.join(temporary, 'out.ged')])
    expect(status).toBe(1)
    expect(stderr).toContain("Couldn't open the file")
    expect(stdout + stderr).not.toContain('Surnameish')
  })

  it('prints usage and fails without two paths', () => {
    const { status, stderr } = run([FIXTURE])
    expect(status).toBe(1)
    expect(stderr).toContain('Usage: pnpm gedcom-convert <input .ged file> <output .ged file>')
  })
})
