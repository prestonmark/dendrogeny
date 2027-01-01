import type { ChildRelationship } from '@dendrogeny/domain'
import { describe, expect, it } from 'vitest'
import {
  BOX_HEIGHT,
  BOX_WIDTH,
  boxCenter,
  boxContents,
  centeredOn,
  COLUMN_WIDTH,
  connectorLook,
  DASHES,
  familyLines,
  fitName,
  hiddenMarker,
  hiddenMarkerTitle,
  wrapText,
  motionDuration,
  PICTURE_MARGIN,
  pictureBounds,
  partnersLine,
  PHOTO_SIZE,
  photosWanted,
  ROW_HEIGHT,
} from './drawing.ts'
import type { LayoutBox } from './layout.ts'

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

describe('boxContents (#241)', () => {
  const at = { x: 200, y: 136 }
  const words = (name: string, years: string | undefined, photo: boolean) =>
    boxContents(at, name, years, photo).lines.map(({ text }) => text)

  it('centers the words of someone without a photo across their box, as before', () => {
    const contents = boxContents(at, 'Ivy Larkspur', '1850 – 1921', false)
    expect(contents.photo).toBeUndefined()
    expect(contents.text).toEqual({ x: 200, anchor: 'middle' })
    expect(contents.lines).toMatchObject([
      { text: 'Ivy Larkspur', kind: 'name' },
      { text: '1850 – 1921', kind: 'years' },
    ])
    expect(words('Bartholomew Montgomery-Larkspur', undefined, false)).toEqual([
      'Bartholomew',
      'Montgomery-Larkspur',
    ])
  })

  it('puts a photo at the left of the box, and the words beside it', () => {
    const { photo, text } = boxContents(at, 'Ivy Larkspur', '1850 – 1921', true)
    const left = at.x - BOX_WIDTH / 2
    if (!photo) throw new Error('No photo')
    expect(photo).toMatchObject({ width: PHOTO_SIZE, height: PHOTO_SIZE })
    expect(photo.x).toBeGreaterThan(left)
    expect(photo.y + PHOTO_SIZE / 2).toBe(at.y)
    expect(text.anchor).toBe('start')
    expect(text.x).toBeGreaterThan(photo.x + PHOTO_SIZE)
    expect(text.x).toBeLessThan(left + BOX_WIDTH / 2)
  })

  it('breaks a name over up to three lines beside a photo, where there is less room', () => {
    expect(words('Ivy Larkspur', '1850 – 1921', true)).toEqual(['Ivy Larkspur', '1850 – 1921'])
    expect(words('Temperance Marrowdale', undefined, true)).toEqual(['Temperance', 'Marrowdale'])
    expect(words('Ivy Temperance Marrowdale', '1850 – 1921', true)).toEqual([
      'Ivy',
      'Temperance',
      'Marrowdale',
      '1850 – 1921',
    ])
  })

  it('gives the name two lines when the years need two', () => {
    const lines = words('Ivy Temperance Marrowdale', 'about 1850 – about 1921', true)
    expect(lines).toHaveLength(4)
    expect(lines[1]?.endsWith('…')).toBe(true)
    expect(lines.slice(2).join(' ')).toBe('about 1850 – about 1921')
  })

  it('keeps every line inside the box', () => {
    for (const photo of [true, false]) {
      for (const years of [undefined, '1850 – 1921', '15 March 1700/01 – 3 February 1749']) {
        const name = 'Bartholomew Fitzwilliam Montgomery Larkspur the Younger'
        for (const { baseline } of boxContents(at, name, years, photo).lines) {
          expect(baseline).toBeGreaterThan(at.y - BOX_HEIGHT / 2 + 10)
          expect(baseline).toBeLessThan(at.y + BOX_HEIGHT / 2 - 3)
        }
      }
    }
  })
})

describe('photosWanted (#241)', () => {
  const size = { width: 800, height: 600 }
  const row = [-20, -4, -1, 0, 1, 4, 20].map((x) => ({ x, generation: 0 }))
  const across = (view: { x: number; y: number; k: number }, boxes = row) =>
    photosWanted(boxes, view, size).map(({ x }) => x)

  it('are those in view and up to half a view beyond it', () => {
    // 800 wide with the focus person in the middle: 400 each way, and 400 more.
    expect(across({ x: 400, y: 300, k: 1 })).toEqual([-4, -1, 0, 1, 4])
  })

  it('follow the view as it moves', () => {
    expect(across({ x: 400 - 20 * COLUMN_WIDTH, y: 300, k: 1 })).toEqual([20])
  })

  it('leave out rows far above and below', () => {
    const column = [-10, -1, 0, 1, 10].map((generation) => ({ x: 0, generation }))
    expect(
      photosWanted(column, { x: 400, y: 300, k: 1 }, size).map((box) => box.generation),
    ).toEqual([-1, 0, 1])
  })

  it('are more when zoomed out', () => {
    expect(across({ x: 400, y: 300, k: 0.5 }, [{ x: 7, generation: 0 }])).toEqual([7])
  })

  it('are none when zoomed out until a face would be a dot', () => {
    expect(across({ x: 400, y: 300, k: 0.2 })).toEqual([])
  })

  it('are none before the view has a size', () => {
    expect(photosWanted(row, { x: 0, y: 0, k: 1 }, { width: 0, height: 0 })).toEqual([])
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

// Lines (#154): partners are joined; one line drops from each couple to a bar over their
// children, and each child hangs from the bar. Pixels: columns 200 apart, rows 136 apart,
// boxes 176 by 80, so a row's boxes end 40 below its center and the next row's start 96 below.

const person = (key: string, x: number, generation: number, personId = key): LayoutBox => ({
  kind: 'person',
  key,
  personId,
  role: 'descendant',
  x,
  generation,
  repeated: false,
})
const placeholder = (key: string, x: number, generation: number): LayoutBox => ({
  kind: 'missing-parent',
  key,
  childKey: 'kid',
  x,
  generation,
})
const boxesByKey = (...boxes: LayoutBox[]) => new Map(boxes.map((box) => [box.key, box]))
const names: Record<string, string> = {
  wren: 'Wren Larkspur',
  ash: 'Ash Thistlewood',
  bart: 'Bartholomew Montgomery-Larkspur',
  nameless: '',
}
const nameOf = (personId: string) => names[personId] ?? personId

describe('partnersLine', () => {
  it('joins partners side by side with a straight line between their boxes', () => {
    const byKey = boxesByKey(person('ada', 0, 0), person('bram', 1, 0))
    expect(partnersLine({ kind: 'partners', familyId: 'f', from: 'ada', to: 'bram' }, byKey)).toBe(
      'M88,0H112',
    )
    // Whichever way round, and however far apart.
    expect(partnersLine({ kind: 'partners', from: 'bram', to: 'ada' }, byKey)).toBe('M88,0H112')
    const apart = boxesByKey(person('dad', -2, -1), person('mum', 1, -1))
    expect(partnersLine({ kind: 'partners', from: 'dad', to: 'mum' }, apart)).toBe('M-312,-136H112')
  })

  it('runs below the boxes between, at its depth, from beside the middle of the person', () => {
    const byKey = boxesByKey(person('ada', 0, 0), person('eve', 4, 0))
    expect(
      partnersLine({ kind: 'partners', familyId: 'f', from: 'ada', to: 'eve', below: 1 }, byKey),
    ).toBe('M12,40V48H800V40')
    expect(
      partnersLine({ kind: 'partners', familyId: 'f', from: 'ada', to: 'eve', below: 2 }, byKey),
    ).toBe('M24,40V56H800V40')
  })

  it("gives nothing when a box isn't in the layout", () => {
    expect(
      partnersLine({ kind: 'partners', from: 'ada', to: 'gone' }, boxesByKey(person('ada', 0, 0))),
    ).toBeUndefined()
  })
})

describe('hiddenMarker (#158)', () => {
  const couple = boxesByKey(person('ada', 0, 0), person('bram', 1, 0))

  it("drops from the middle of the couple's line to a tag where the children's bar would be", () => {
    const marker = hiddenMarker(
      { familyId: 'f', parents: ['ada', 'bram'], x: 0.5, count: 2 },
      couple,
    )
    expect(marker).toEqual({
      drop: 'M100,0V58',
      tag: { x: 69, y: 58, width: 62, height: 20 },
      text: '2 more',
    })
    // The tag sits in the gap, clear of the boxes above and below, and within half a column.
    const tag = marker?.tag ?? { x: 0, y: 0, width: 0, height: 0 }
    expect(tag.y).toBeGreaterThan(BOX_HEIGHT / 2)
    expect(tag.y + tag.height).toBeLessThan(ROW_HEIGHT - BOX_HEIGHT / 2)
    expect(tag.width).toBeLessThan(COLUMN_WIDTH)
  })

  it("drops from a lone parent's box, or from a partners line below the boxes", () => {
    const lone = hiddenMarker({ familyId: 'f', parents: ['ada'], x: 0, count: 1 }, couple)
    expect(lone?.drop).toBe('M0,40V58')
    expect(lone?.text).toBe('1 more')
    const below = hiddenMarker(
      { familyId: 'f', parents: ['ada', 'bram'], x: 0.5, below: 1, count: 1 },
      couple,
    )
    expect(below?.drop).toBe('M100,48V58')
  })

  it("gives nothing when a parent's box isn't in the layout", () => {
    expect(
      hiddenMarker({ familyId: 'f', parents: ['ada', 'gone'], x: 0.5, count: 1 }, couple),
    ).toBeUndefined()
  })

  it('says how many are left out, and who to center on to see them', () => {
    expect(hiddenMarkerTitle(1, ['Ada Brook', 'Bram Brook'])).toBe(
      '1 child not shown here. Center the tree on Ada Brook or Bram Brook to see them.',
    )
    expect(hiddenMarkerTitle(3, ['Ada Brook', ''])).toBe(
      '3 children not shown here. Center the tree on Ada Brook or the parent with no name to see them.',
    )
  })
})

describe('familyLines', () => {
  const couple = [person('ada', 0, 0), person('bram', 1, 0)]
  const birth = (key: string) => ({ key, relationships: ['birth', 'birth'] as ChildRelationship[] })

  it("drops from the middle of the couple's line to a bar over the children, each hanging from it", () => {
    const byKey = boxesByKey(...couple, person('cora', -0.5, 1), person('dov', 1.5, 1))
    const lines = familyLines(
      {
        kind: 'children',
        familyId: 'f',
        parents: ['ada', 'bram'],
        x: 0.5,
        children: [birth('cora'), birth('dov')],
      },
      byKey,
      nameOf,
    )
    expect(lines?.drop).toBe('M100,0V68M-100,68H300')
    expect(lines?.children.map((child) => [child.key, child.d])).toEqual([
      ['cora', 'M-100,68V96'],
      ['dov', 'M300,68V96'],
    ])
  })

  it("drops from a lone parent's box, with no bar for a child straight below", () => {
    const byKey = boxesByKey(person('ada', 0, 0), person('cora', 0, 1))
    const lines = familyLines(
      {
        kind: 'children',
        familyId: 'f',
        parents: ['ada'],
        x: 0,
        children: [{ key: 'cora', relationships: ['birth'] }],
      },
      byKey,
      nameOf,
    )
    expect(lines?.drop).toBe('M0,40V68')
    expect(lines?.children.map((child) => child.d)).toEqual(['M0,68V96'])
  })

  it('drops from the line below the boxes, for partners with others between them', () => {
    const byKey = boxesByKey(person('ada', 0, 0), person('eve', 4, 0), person('c4', 3.5, 1))
    const lines = familyLines(
      {
        kind: 'children',
        familyId: 'f',
        parents: ['ada', 'eve'],
        x: 3.5,
        below: 2,
        children: [birth('c4')],
      },
      byKey,
      nameOf,
    )
    expect(lines?.drop).toBe('M700,56V68')
  })

  describe("each child's own line", () => {
    const byKey = boxesByKey(
      person('mum', 0, 0, 'wren'),
      person('dad', 1, 0, 'ash'),
      person('kid', 0.5, 1),
    )
    const drawn = (relationships: ChildRelationship[], parents = ['mum', 'dad']) =>
      familyLines(
        {
          kind: 'children',
          familyId: 'f',
          parents,
          x: 0.5,
          children: [{ key: 'kid', relationships }],
        },
        byKey,
        nameOf,
      )?.children[0]

    it('is plain, without a label, for a birth child of both parents', () => {
      expect(drawn(['birth', 'birth'])).toEqual({
        key: 'kid',
        d: 'M100,68V96',
        relationship: 'birth',
      })
    })

    it('has the pattern and label of a link the child has to both parents', () => {
      expect(drawn(['adopted', 'adopted'])).toEqual({
        key: 'kid',
        d: 'M100,68V96',
        relationship: 'adopted',
        dashes: DASHES.dashed,
        label: { x: 104, y: 82, text: 'adopted' },
      })
    })

    it('names the parent when the child is linked to each in a different way', () => {
      expect(drawn(['birth', 'adopted'])).toMatchObject({
        relationship: 'adopted',
        dashes: DASHES.dashed,
        label: { text: 'adopted by Ash Thistlewood' },
      })
      expect(drawn(['step', 'adopted'])).toMatchObject({
        relationship: 'step',
        dashes: DASHES.dotted,
        label: { text: 'step by Wren Larkspur, adopted by Ash Thistlewood' },
      })
    })

    it('is dotted, without a label, when a link is of unknown kind', () => {
      const line = drawn(['birth', 'unknown'])
      expect(line).toMatchObject({ relationship: 'unknown', dashes: DASHES.dotted })
      expect(line?.label).toBeUndefined()
    })

    it('shortens a long name, and says when a parent has none', () => {
      const long = boxesByKey(
        person('mum', 0, 0, 'wren'),
        person('dad', 1, 0, 'bart'),
        person('kid', 0.5, 1),
      )
      const unnamed = boxesByKey(
        person('mum', 0, 0, 'wren'),
        person('dad', 1, 0, 'nameless'),
        person('kid', 0.5, 1),
      )
      const family = {
        kind: 'children' as const,
        familyId: 'f',
        parents: ['mum', 'dad'],
        x: 0.5,
        children: [{ key: 'kid', relationships: ['birth', 'step'] as ChildRelationship[] }],
      }
      expect(familyLines(family, long, nameOf)?.children[0]?.label?.text).toBe(
        'step by Bartholomew Mon…',
      )
      expect(familyLines(family, unnamed, nameOf)?.children[0]?.label?.text).toBe(
        'step by an unnamed parent',
      )
    })

    it("follows the recorded parent, not a placeholder for one who isn't recorded", () => {
      const withPlaceholder = boxesByKey(
        person('mum', 0, 0, 'wren'),
        placeholder('gap', 1, 0),
        person('kid', 0.5, 1),
      )
      const family = (relationships: ChildRelationship[]) => ({
        kind: 'children' as const,
        parents: ['mum', 'gap'],
        x: 0.5,
        children: [{ key: 'kid', relationships }],
      })
      expect(
        familyLines(family(['birth', 'unknown']), withPlaceholder, nameOf)?.children[0],
      ).toEqual({
        key: 'kid',
        d: 'M100,68V96',
        relationship: 'birth',
      })
      expect(
        familyLines(family(['adopted', 'unknown']), withPlaceholder, nameOf)?.children[0]?.label
          ?.text,
      ).toBe('adopted')
      // With neither parent recorded, the link is of unknown kind.
      const neither = boxesByKey(
        placeholder('a', 0, 0),
        placeholder('b', 1, 0),
        person('kid', 0.5, 1),
      )
      const line = familyLines(
        { ...family(['unknown', 'unknown']), parents: ['a', 'b'] },
        neither,
        nameOf,
      )?.children[0]
      expect(line).toMatchObject({ relationship: 'unknown', dashes: DASHES.dotted })
    })
  })

  it("gives nothing when a parent's box isn't in the layout", () => {
    expect(
      familyLines(
        { kind: 'children', parents: ['ada', 'gone'], x: 0.5, children: [] },
        boxesByKey(person('ada', 0, 0)),
        nameOf,
      ),
    ).toBeUndefined()
  })
})
