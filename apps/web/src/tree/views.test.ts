import { describe, expect, it } from 'vitest'
import { FAMILY_DEFAULT_DOWN, FAMILY_DEFAULT_UP, FAMILY_MAX_GENERATIONS } from './family-layout.ts'
import { DEFAULT_DOWN, DEFAULT_UP, MAX_GENERATIONS } from './layout.ts'
import { generationsShown, VIEW_GENERATIONS, viewOf } from './views.ts'

describe('tree views (#156)', () => {
  it('reads the view from the address, with Whole family for anything else', () => {
    expect(viewOf('hourglass')).toBe('hourglass')
    expect(viewOf('family')).toBe('family')
    expect(viewOf(undefined)).toBe('family')
    expect(viewOf('fan')).toBe('family')
  })

  it("agrees with each layout's own usual numbers and limits", () => {
    const { family, hourglass } = VIEW_GENERATIONS
    expect([family.up.usual, family.down.usual]).toEqual([FAMILY_DEFAULT_UP, FAMILY_DEFAULT_DOWN])
    expect([family.up.max, family.down.max]).toEqual([
      FAMILY_MAX_GENERATIONS,
      FAMILY_MAX_GENERATIONS,
    ])
    expect([hourglass.up.usual, hourglass.down.usual]).toEqual([DEFAULT_UP, DEFAULT_DOWN])
    expect([hourglass.up.max, hourglass.down.max]).toEqual([MAX_GENERATIONS, MAX_GENERATIONS])
  })

  it('shows the usual number, or the nearest one allowed', () => {
    const range = { usual: 2, min: 1, max: 4 }
    expect(generationsShown(range, undefined)).toBe(2)
    expect(generationsShown(range, 3)).toBe(3)
    expect(generationsShown(range, 7)).toBe(4)
    expect(generationsShown(range, 0)).toBe(1)
  })
})
