// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ACORN, ACORN_SMALL, LONG_WAIT, OAK, OAK_SMALL } from './shapes.ts'

// The drawings in branding/ are the source (#178). The app draws the same shapes, so these
// tests keep the two in step: a redrawn logo fails here until the app's copy changes too.

const source = (name: string) =>
  readFileSync(new URL(`../../../../branding/${name}`, import.meta.url), 'utf8')
const paths = (svg: string) => [...svg.matchAll(/ d="([^"]+)"/g)].map(([, d = '']) => d)

describe('the shapes match the drawings in branding/', () => {
  it.each([
    ['dendrogeny-logo.svg', OAK],
    ['dendrogeny-logo-small.svg', OAK_SMALL],
    ['dendrogeny-acorn.svg', ACORN],
    ['dendrogeny-acorn-small.svg', ACORN_SMALL],
  ])('%s', (file, shape) => {
    expect(paths(source(file))).toEqual(shape)
  })

  it('dendrogeny-loader-long.svg: the oak, a sprout and a small acorn', () => {
    expect(paths(source('dendrogeny-loader-long.svg'))).toEqual([
      ...LONG_WAIT.oak,
      ...LONG_WAIT.sprout,
      ...LONG_WAIT.acorn,
    ])
  })

  it('dendrogeny-loader-short.svg: the rocking acorn', () => {
    expect(paths(source('dendrogeny-loader-short.svg'))).toEqual(ACORN)
  })
})

describe('the favicon', () => {
  const favicon = readFileSync(new URL('../../public/favicon.svg', import.meta.url), 'utf8')

  it('is the small oak, which switches colour in dark mode', () => {
    expect(paths(favicon)).toEqual(OAK_SMALL)
    expect(favicon).toContain('prefers-color-scheme: dark')
  })

  it('leaves out the provenance block the source files carry, to stay small', () => {
    expect(favicon).not.toContain('<metadata')
    expect(favicon).not.toContain('c2pa')
    expect(favicon.length).toBeLessThan(2500)
  })
})
