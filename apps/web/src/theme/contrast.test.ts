import { describe, expect, it } from 'vitest'
import { contrastRatio } from './contrast.ts'

// WCAG 2.2's contrast ratio: (lighter + 0.05) / (darker + 0.05) of relative luminance.

describe('contrastRatio', () => {
  it('is 21 for black on white, either way round', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5)
    expect(contrastRatio('#FFFFFF', '#000000')).toBeCloseTo(21, 5)
  })

  it('is 1 for a colour on itself', () => {
    expect(contrastRatio('#1F6F54', '#1F6F54')).toBe(1)
  })

  it('matches known values', () => {
    // #767676 is the lightest grey that passes 4.5:1 on white.
    expect(contrastRatio('#767676', '#FFFFFF')).toBeCloseTo(4.54, 2)
    expect(contrastRatio('#777777', '#FFFFFF')).toBeLessThan(4.5)
  })

  it('reads lower-case and three-digit colours', () => {
    expect(contrastRatio('#fff', '#000')).toBeCloseTo(21, 5)
  })

  it.each([['red'], ['#12345'], ['rgb(0 0 0)'], ['#GGGGGG']])('refuses %s', (colour) => {
    expect(() => contrastRatio(colour, '#FFFFFF')).toThrow(/colour/)
  })
})
