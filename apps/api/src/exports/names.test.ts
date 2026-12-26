import { describe, expect, it } from 'vitest'
import { contentDisposition, exportFileName } from './names.ts'

const DAY = new Date('2026-12-26T23:30:00.000Z')

describe('exportFileName', () => {
  it("gives the tree's name and the date, as a .ged file", () => {
    expect(exportFileName('Test tree', DAY)).toBe('Test tree 2026-12-26.ged')
  })

  it('uses the date in UTC', () => {
    expect(exportFileName('Test tree', new Date('2026-12-27T00:30:00+02:00'))).toBe(
      'Test tree 2026-12-26.ged',
    )
  })

  it.each([
    [
      'characters file systems refuse',
      'Fernsby/Esterland: "1700s"? <a|b> *\\',
      'Fernsby Esterland 1700s a b',
    ],
    ['control characters and line breaks', 'Line\none\ttab\u0000', 'Line one tab'],
    ['runs of spaces', '  Many    spaces  ', 'Many spaces'],
    ['dots at the ends', '..hidden. ', 'hidden'],
  ])('replaces %s', (_, name, safe) => {
    expect(exportFileName(name, DAY)).toBe(`${safe} 2026-12-26.ged`)
  })

  it('keeps letters from any language', () => {
    expect(exportFileName('Familie Müller – Zoë', DAY)).toBe('Familie Müller – Zoë 2026-12-26.ged')
  })

  it('shortens a long name to 80 characters, without splitting a character', () => {
    const name = 'é'.repeat(70) + '👨‍👩‍👧' + 'x'.repeat(30)
    const safe = exportFileName(name, DAY).replace(' 2026-12-26.ged', '')
    expect([...new Intl.Segmenter().segment(safe)]).toHaveLength(80)
    expect(safe.startsWith('é'.repeat(70) + '👨‍👩‍👧')).toBe(true)
  })

  it('falls back to "Family tree" when nothing is left', () => {
    expect(exportFileName('/// ...', DAY)).toBe('Family tree 2026-12-26.ged')
  })
})

describe('contentDisposition', () => {
  it('names the download, with an ASCII fallback and the full name encoded', () => {
    expect(contentDisposition('Familie Müller 2026-12-26.ged')).toBe(
      `attachment; filename="Familie M_ller 2026-12-26.ged"; filename*=UTF-8''Familie%20M%C3%BCller%202026-12-26.ged`,
    )
  })

  it("escapes what the header's quoting and encoding need", () => {
    expect(contentDisposition("It's 100% (ours).ged")).toBe(
      `attachment; filename="It's 100% (ours).ged"; filename*=UTF-8''It%27s%20100%25%20%28ours%29.ged`,
    )
  })
})
