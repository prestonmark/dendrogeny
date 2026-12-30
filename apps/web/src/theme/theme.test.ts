// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { contrastRatio } from './contrast.ts'

// The look's colours live once, in index.css (#97): light ones in Tailwind's @theme, and the
// same names again for dark mode. These tests read that file, so a colour changed later
// can't drop below WCAG AA without failing here.

const css = readFileSync(new URL('../index.css', import.meta.url), 'utf8')

const TOKENS = [
  'page',
  'surface',
  'ink',
  'quiet',
  'line',
  'accent',
  'on-accent',
  'highlight',
  'focus',
  'header',
  'on-header',
  'mark-on-header',
  'warning',
  'on-warning',
  'error',
  'on-error',
  'danger',
  'on-danger',
  // The illustrations' greens (#181), beside accent and highlight.
  'art-mid',
  'art-pale',
  'art-faint',
] as const

type Token = (typeof TOKENS)[number]

/** The --color-* values declared in the first block that starts with `opening`. */
function colours(opening: RegExp): Map<string, string> {
  const start = css.search(opening)
  if (start < 0) throw new Error(`No block matching ${String(opening)}`)
  let depth = 0
  let end = start
  for (let index = css.indexOf('{', start); index < css.length; index++) {
    if (css[index] === '{') depth++
    if (css[index] === '}' && --depth === 0) {
      end = index
      break
    }
  }
  const block = css.slice(start, end)
  return new Map(
    [...block.matchAll(/--color-([a-z-]+):\s*([^;]+);/g)].map(([, name = '', value = '']) => [
      name,
      value.trim(),
    ]),
  )
}

const SCHEMES = {
  light: colours(/@theme\s*\{/),
  dark: colours(/@media\s*\(prefers-color-scheme:\s*dark\)\s*\{/),
}

/** Text needs 4.5:1; focus rings, field borders and the logo, which aren't text, need 3:1. */
const PAIRS: [foreground: Token, background: Token, minimum: number][] = [
  ['ink', 'page', 4.5],
  ['ink', 'surface', 4.5],
  ['ink', 'highlight', 4.5],
  ['quiet', 'page', 4.5],
  ['quiet', 'surface', 4.5],
  ['quiet', 'highlight', 4.5],
  ['accent', 'page', 4.5],
  ['accent', 'surface', 4.5],
  ['on-accent', 'accent', 4.5],
  ['on-header', 'header', 4.5],
  // The logo in the header is a picture, not text, so it needs 3:1 (#178).
  ['mark-on-header', 'header', 3],
  ['on-warning', 'warning', 4.5],
  ['on-error', 'error', 4.5],
  ['on-error', 'page', 4.5],
  ['on-error', 'surface', 4.5],
  ['on-danger', 'danger', 4.5],
  ['focus', 'page', 3],
  ['focus', 'surface', 3],
  ['focus', 'highlight', 3],
]

describe.each(Object.entries(SCHEMES))('the %s colours', (_, scheme) => {
  it('define every token as a hex colour', () => {
    for (const token of TOKENS) {
      expect(scheme.get(token), token).toMatch(/^#[0-9A-Fa-f]{6}$/)
    }
  })

  it.each(PAIRS)('%s on %s reaches %d:1', (foreground, background, minimum) => {
    const ratio = contrastRatio(scheme.get(foreground) ?? '', scheme.get(background) ?? '')
    expect(ratio).toBeGreaterThanOrEqual(minimum)
  })
})

describe('the stylesheet', () => {
  it('follows the device setting for dark mode, with matching form controls', () => {
    expect(css).toMatch(/color-scheme:\s*light dark/)
  })

  it('sets Figtree as the font, before system fonts', () => {
    expect(css).toMatch(/--font-sans:\s*'Figtree Variable',[^;]*system-ui/)
  })

  it('loads nothing from other sites, as the content security policy allows only the site', () => {
    expect(css).not.toMatch(/https?:\/\//)
  })
})
