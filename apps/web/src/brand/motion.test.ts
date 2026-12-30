// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// The loaders' animations live in index.css, because the Content Security Policy allows
// only `style-src 'self'`: a <style> element in a picture would be blocked (#178).

const css = readFileSync(new URL('../index.css', import.meta.url), 'utf8')
const PARTS = ['dg-rock', 'dg-oak', 'dg-oakgrow', 'dg-sprout', 'dg-acorn', 'dg-acornsize']

/** The text of every `@media (prefers-reduced-motion: reduce)` block. */
function reducedMotionBlocks(): string {
  const blocks: string[] = []
  for (const match of css.matchAll(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{/g)) {
    let depth = 0
    for (let index = match.index + match[0].length - 1; index < css.length; index++) {
      if (css[index] === '{') depth++
      if (css[index] === '}' && --depth === 0) {
        blocks.push(css.slice(match.index, index))
        break
      }
    }
  }
  return blocks.join('\n')
}

describe('the loading animations', () => {
  it.each(PARTS)('.%s is animated by a keyframes rule in the stylesheet', (part) => {
    expect(css).toMatch(new RegExp(`\\.${part}\\s*\\{[^}]*animation:\\s*${part}\\b`))
    expect(css).toContain(`@keyframes ${part} {`)
  })

  it.each(PARTS)('.%s stands still when the device asks for less motion', (part) => {
    expect(reducedMotionBlocks()).toMatch(
      new RegExp(`\\.${part}\\b[^{}]*\\{[^}]*animation:\\s*none`),
    )
  })

  it('puts no <style> element in any component', () => {
    const sources = (readdirSync(new URL('..', import.meta.url), { recursive: true }) as string[])
      .filter((path) => path.endsWith('.tsx') && !path.endsWith('.test.tsx'))
      .filter((path) =>
        readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').includes('<style'),
      )
    expect(sources).toEqual([])
  })
})
