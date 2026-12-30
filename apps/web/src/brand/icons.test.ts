// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// The tab and home-screen icons (#178): an SVG favicon for browsers that take one, a PNG for
// those that don't, and an Apple touch icon, which iPhones show on the home screen.

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8')
const publicFile = (name: string) => readFileSync(new URL(`../../public/${name}`, import.meta.url))

/** A PNG's width and height, from its IHDR chunk. */
function pngSize(bytes: Buffer): [number, number] {
  expect(bytes.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)]
}

describe('index.html', () => {
  it('links the SVG favicon', () => {
    expect(html).toContain('<link rel="icon" href="/favicon.svg" type="image/svg+xml" />')
  })

  it('links a 32-pixel PNG for browsers without SVG favicons', () => {
    expect(html).toContain(
      '<link rel="icon" href="/favicon-32.png" sizes="32x32" type="image/png" />',
    )
  })

  it('links the Apple touch icon', () => {
    expect(html).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png" />')
  })
})

describe('the icon files', () => {
  it('favicon-32.png is 32 by 32', () => {
    expect(pngSize(publicFile('favicon-32.png'))).toEqual([32, 32])
  })

  it('apple-touch-icon.png is 180 by 180', () => {
    expect(pngSize(publicFile('apple-touch-icon.png'))).toEqual([180, 180])
  })
})
