import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { AcornMark, OakMark } from './Marks.tsx'
import { ACORN, ACORN_SMALL, OAK, OAK_SMALL } from './shapes.ts'

afterEach(cleanup)

const drawn = (container: HTMLElement) => {
  const svg = container.querySelector('svg')
  if (!svg) throw new Error('No picture drawn')
  return {
    svg,
    paths: [...svg.querySelectorAll('path')].map((path) => path.getAttribute('d')),
  }
}

describe.each([
  ['OakMark', OakMark, OAK, OAK_SMALL],
  ['AcornMark', AcornMark, ACORN, ACORN_SMALL],
] as const)('%s', (_, Mark, detailed, small) => {
  it('is decoration: hidden from screen readers, never focused', () => {
    const { svg } = drawn(render(<Mark size={24} />).container)
    expect(svg.getAttribute('aria-hidden')).toBe('true')
    expect(svg.getAttribute('focusable')).toBe('false')
  })

  it('takes its colour from the text around it', () => {
    const { svg } = drawn(render(<Mark size={24} />).container)
    expect(svg.getAttribute('fill')).toBe('currentColor')
  })

  it('is drawn at the size asked for', () => {
    const { svg } = drawn(render(<Mark size={28} />).container)
    expect([svg.getAttribute('width'), svg.getAttribute('height')]).toEqual(['28', '28'])
  })

  it('uses the simpler cut below 60 pixels, where the detail would blur', () => {
    expect(drawn(render(<Mark size={59} />).container).paths).toEqual(small)
  })

  it('uses the detailed cut from 60 pixels up', () => {
    expect(drawn(render(<Mark size={60} />).container).paths).toEqual(detailed)
  })
})
