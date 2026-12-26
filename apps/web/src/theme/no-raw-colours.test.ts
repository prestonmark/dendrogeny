// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Components use the theme's names (bg-surface, text-ink, …), never Tailwind's own palette,
// so the look and dark mode change in one place (#97).

const PALETTE =
  'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose'
const UTILITIES =
  'bg|text|border|outline|divide|ring|ring-offset|decoration|fill|stroke|from|via|to|accent|caret|placeholder|shadow'
const RAW = new RegExp(`\\b(?:${UTILITIES})-(?:(?:${PALETTE})-\\d{2,3}|white|black)\\b`, 'g')

const sources = (readdirSync(new URL('..', import.meta.url), { recursive: true }) as string[])
  .filter((path) => path.endsWith('.tsx') && !path.endsWith('.test.tsx'))
  .sort()

describe('component colours', () => {
  it('finds the components to check', () => {
    expect(sources.length).toBeGreaterThan(10)
  })

  it.each(sources)('%s uses only theme colours', (path) => {
    const text = readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
    expect(text.match(RAW) ?? []).toEqual([])
  })
})
