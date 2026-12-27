import { describe, expect, it } from 'vitest'
import {
  BOX_HEIGHT,
  BOX_WIDTH,
  boxCenter,
  centeredOn,
  COLUMN_WIDTH,
  connectorLook,
  fitName,
  wrapText,
  motionDuration,
  PICTURE_MARGIN,
  pictureBounds,
  ROW_HEIGHT,
} from './drawing.ts'

// Turning the layout's positions into the SVG's pixels, and how lines and motion look
// (ADR 0010, #85). Pure, so the component only applies them.

describe('boxCenter', () => {
  it('turns box widths and generations into pixels, the focus person at 0, 0', () => {
    expect(boxCenter({ x: 0, generation: 0 })).toEqual({ x: 0, y: 0 })
    expect(boxCenter({ x: -1.5, generation: -2 })).toEqual({
      x: -1.5 * COLUMN_WIDTH,
      y: -2 * ROW_HEIGHT,
    })
  })

  it('leaves room between boxes for lines and labels', () => {
    expect(COLUMN_WIDTH).toBeGreaterThan(BOX_WIDTH)
    expect(ROW_HEIGHT - BOX_HEIGHT).toBeGreaterThanOrEqual(40)
  })
})

describe('connectorLook', () => {
  it('draws birth links as plain lines, without a label', () => {
    expect(connectorLook('birth')).toEqual({ pattern: 'solid' })
  })

  it.each([
    ['adopted', 'dashed'],
    ['foster', 'dashed'],
    ['step', 'dotted'],
    ['other', 'dotted'],
  ] as const)(
    'draws %s links %s, and labels them, not telling them apart by colour',
    (relationship, pattern) => {
      expect(connectorLook(relationship)).toEqual({ pattern, label: relationship })
    },
  )

  it('draws a link of unknown kind dotted, without a label', () => {
    expect(connectorLook('unknown')).toEqual({ pattern: 'dotted' })
  })
})

describe('fitName', () => {
  it('keeps a name that fits', () => {
    expect(fitName('Wren Larkspur')).toBe('Wren Larkspur')
  })

  it('shortens a long name with an ellipsis, at a whole character', () => {
    const fitted = fitName('Bartholomew Montgomery-Larkspur the Younger')
    expect(fitted.endsWith('…')).toBe(true)
    expect([...new Intl.Segmenter().segment(fitted)].length).toBeLessThanOrEqual(22)
    expect(fitName('Zoë Ümlaut-Ångström de la Fontaine Larkspur').endsWith('…')).toBe(true)
  })

  it('says when no name was recorded', () => {
    expect(fitName('')).toBe('No name recorded')
  })
})

describe('centeredOn', () => {
  it('puts a point in the middle of the view at the scale given', () => {
    expect(centeredOn({ x: 0, y: 0 }, { width: 400, height: 600 }, 1)).toEqual({
      x: 200,
      y: 300,
      k: 1,
    })
    expect(centeredOn({ x: 100, y: -50 }, { width: 400, height: 600 }, 2)).toEqual({
      x: 0,
      y: 400,
      k: 2,
    })
  })
})

describe('motionDuration', () => {
  it('animates recentering and zooming', () => {
    expect(motionDuration(false)).toBeGreaterThan(0)
  })

  it("doesn't animate with reduced motion", () => {
    expect(motionDuration(true)).toBe(0)
  })
})

describe('wrapText', () => {
  it('keeps text that fits on one line', () => {
    expect(wrapText('Wren Larkspur', 22, 2)).toEqual(['Wren Larkspur'])
  })

  it('breaks between words', () => {
    expect(wrapText('Rupert Quillfeather Esq.', 22, 2)).toEqual(['Rupert Quillfeather', 'Esq.'])
    expect(wrapText('15 March 1700/01 – 3 February 1749 (Julian)', 27, 2)).toEqual([
      '15 March 1700/01 – 3',
      'February 1749 (Julian)',
    ])
  })

  it('cuts only the last line, with an ellipsis', () => {
    const lines = wrapText('Bartholomew Montgomery-Larkspur the Younger of Fernsby Hall', 22, 2)
    expect(lines).toHaveLength(2)
    expect(lines[0]).toBe('Bartholomew')
    expect(lines[1]?.endsWith('…')).toBe(true)
    expect([...new Intl.Segmenter().segment(lines[1] ?? '')].length).toBeLessThanOrEqual(22)
  })

  it('cuts a word too long for any line', () => {
    expect(wrapText('Wolfeschlegelsteinhausenbergerdorff', 22, 2)).toEqual([
      'Wolfeschlegelsteinhau…',
    ])
  })
})

describe('pictureBounds (#93)', () => {
  it('holds every box, with a margin all round', () => {
    const boxes = [
      { x: 0, generation: 0 },
      { x: -1.5, generation: -2 },
      { x: 2, generation: 1 },
    ]
    const left = -1.5 * COLUMN_WIDTH - BOX_WIDTH / 2 - PICTURE_MARGIN
    const right = 2 * COLUMN_WIDTH + BOX_WIDTH / 2 + PICTURE_MARGIN
    const top = -2 * ROW_HEIGHT - BOX_HEIGHT / 2 - PICTURE_MARGIN
    const bottom = ROW_HEIGHT + BOX_HEIGHT / 2 + PICTURE_MARGIN
    expect(pictureBounds(boxes)).toEqual({
      x: left,
      y: top,
      width: right - left,
      height: bottom - top,
    })
  })

  it('fits one box', () => {
    expect(pictureBounds([{ x: 0, generation: 0 }])).toEqual({
      x: -BOX_WIDTH / 2 - PICTURE_MARGIN,
      y: -BOX_HEIGHT / 2 - PICTURE_MARGIN,
      width: BOX_WIDTH + 2 * PICTURE_MARGIN,
      height: BOX_HEIGHT + 2 * PICTURE_MARGIN,
    })
  })
})
