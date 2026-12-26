import { describe, expect, it } from 'vitest'
import {
  formatDate,
  genealogicalDateSchema,
  parseDate,
  writeDate,
  type GenealogicalDate,
} from './dates.ts'

// --- Helpers ---

/** Parses a date that must be recognised, failing the test on any warning. */
function parsed(text: string, phrase?: string): GenealogicalDate {
  const result = parseDate(text, phrase)
  if (result.warning) throw new Error(`"${text}" gave the warning ${result.warning}`)
  return result.date
}

/** The structure of a date, without its original text and sort key. */
function shape(date: GenealogicalDate): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(date).filter(([field]) => field !== 'original' && field !== 'sortKey'),
  )
}

function key(text: string): number {
  const sortKey = parsed(text).sortKey
  if (sortKey === undefined) throw new Error(`"${text}" has no sort key`)
  return sortKey
}

const gregorian = (year: number, month?: number, day?: number) => ({
  calendar: 'gregorian' as const,
  year,
  ...(month === undefined ? {} : { month }),
  ...(day === undefined ? {} : { day }),
})

// --- Reading ---

describe('parseDate: standard forms', () => {
  it.each([
    ['12 APR 1725', { kind: 'date', date: gregorian(1725, 4, 12) }],
    ['MAR 1752', { kind: 'date', date: gregorian(1752, 3) }],
    ['1728', { kind: 'date', date: gregorian(1728) }],
    ['800', { kind: 'date', date: gregorian(800) }],
    ['ABT 1705', { kind: 'about', date: gregorian(1705) }],
    ['CAL 1706', { kind: 'calculated', date: gregorian(1706) }],
    ['EST 1702', { kind: 'estimated', date: gregorian(1702) }],
    ['BEF 1760', { kind: 'before', date: gregorian(1760) }],
    ['AFT 1790', { kind: 'after', date: gregorian(1790) }],
    ['BET 1727 AND 1730', { kind: 'between', from: gregorian(1727), to: gregorian(1730) }],
    ['FROM 1750 TO 1785', { kind: 'period', from: gregorian(1750), to: gregorian(1785) }],
    ['FROM 1788', { kind: 'period', from: gregorian(1788) }],
    ['TO 1800', { kind: 'period', to: gregorian(1800) }],
  ])('reads %s', (text, expected) => {
    expect(shape(parsed(text))).toEqual(expected)
  })

  it('keeps the original text exactly', () => {
    expect(parsed('  abt   1890 ').original).toBe('  abt   1890 ')
  })
})

describe('parseDate: dual years', () => {
  it.each(['15 MAR 1700/01', '15 MAR 1700/1701', '15 MAR 1700/1'])('reads %s', (text) => {
    expect(shape(parsed(text))).toEqual({
      kind: 'date',
      date: { ...gregorian(1700, 3, 15), dualYear: true },
    })
  })

  it('rejects a second year that does not follow the first', () => {
    expect(parseDate('15 MAR 1700/03').warning).toBe('unrecognised-date')
  })
})

describe('parseDate: calendars and eras', () => {
  it.each([
    ['@#DJULIAN@ 2 SEP 1752', 'julian', 1752, 9, 2],
    ['JULIAN 5 JAN 1850', 'julian', 1850, 1, 5],
    ['@#DGREGORIAN@ 1 JAN 1900', 'gregorian', 1900, 1, 1],
    ['GREGORIAN 1 JAN 1900', 'gregorian', 1900, 1, 1],
    ['@#DHEBREW@ 14 NSN 5614', 'hebrew', 5614, 8, 14],
    ['HEBREW 14 NSN 5614', 'hebrew', 5614, 8, 14],
    ['@#DFRENCH R@ 12 BRUM 2', 'french-republican', 2, 2, 12],
    ['FRENCH_R 12 BRUM 2', 'french-republican', 2, 2, 12],
  ])('reads %s', (text, calendar, year, month, day) => {
    expect(shape(parsed(text))).toEqual({ kind: 'date', date: { calendar, year, month, day } })
  })

  it('reads a calendar on each date of a range', () => {
    expect(shape(parsed('BET @#DJULIAN@ 1700 AND @#DJULIAN@ 1701'))).toEqual({
      kind: 'between',
      from: { calendar: 'julian', year: 1700 },
      to: { calendar: 'julian', year: 1701 },
    })
  })

  it.each(['44 B.C.', '44 BC', '44 BCE'])('reads %s as before the common era', (text) => {
    expect(shape(parsed(text))).toEqual({ kind: 'date', date: { ...gregorian(44), bce: true } })
  })

  it.each(['@#DROMAN@ 1 JAN 1900', '@#DUNKNOWN@ 1900', '_MYCAL 1 JAN 1900'])(
    'keeps %s as a phrase, because the calendar is not supported',
    (text) => {
      expect(parseDate(text)).toMatchObject({
        date: { kind: 'phrase', phrase: text },
        warning: 'unsupported-calendar',
      })
    },
  )
})

describe('parseDate: phrases', () => {
  it('reads an interpreted date as a date with a phrase', () => {
    expect(shape(parsed('INT 1825 (shortly after the mill fire)'))).toEqual({
      kind: 'date',
      date: gregorian(1825),
      phrase: 'shortly after the mill fire',
    })
  })

  it('reads a phrase in parentheses', () => {
    expect(shape(parsed('(during the great frost)'))).toEqual({
      kind: 'phrase',
      phrase: 'during the great frost',
    })
  })

  it("adds GEDCOM 7's separate PHRASE to the date", () => {
    expect(shape(parsed('1915', 'In the winter of the long frost'))).toEqual({
      kind: 'date',
      date: gregorian(1915),
      phrase: 'In the winter of the long frost',
    })
  })

  it('uses a GEDCOM 7 PHRASE alone when there is no date', () => {
    expect(shape(parsed('', 'Some time before the war'))).toEqual({
      kind: 'phrase',
      phrase: 'Some time before the war',
    })
  })
})

describe('parseDate: common deviations', () => {
  it.each([
    ['abt 12 mar 1890', { kind: 'about', date: gregorian(1890, 3, 12) }],
    ['  ABT   1890  ', { kind: 'about', date: gregorian(1890) }],
    ['12 March 1890', { kind: 'date', date: gregorian(1890, 3, 12) }],
    ['SEPTEMBER 1890', { kind: 'date', date: gregorian(1890, 9) }],
    ['ABOUT 1890', { kind: 'about', date: gregorian(1890) }],
    ['CALCULATED 1890', { kind: 'calculated', date: gregorian(1890) }],
    ['ESTIMATED 1890', { kind: 'estimated', date: gregorian(1890) }],
    ['BEFORE 1890', { kind: 'before', date: gregorian(1890) }],
    ['AFTER 1890', { kind: 'after', date: gregorian(1890) }],
    ['Between 1890 and 1895', { kind: 'between', from: gregorian(1890), to: gregorian(1895) }],
    ['Abt. 1890', { kind: 'about', date: gregorian(1890) }],
    ['Bef. 12 Mar. 1890', { kind: 'before', date: gregorian(1890, 3, 12) }],
  ])('reads %s', (text, expected) => {
    expect(shape(parsed(text))).toEqual(expected)
  })
})

describe('parseDate: dates it cannot read', () => {
  it.each([
    ['30 FEB 1900', 'impossible-date'],
    ['29 FEB 1900', 'impossible-date'],
    ['31 APR 1900', 'impossible-date'],
    ['32 JAN 1900', 'impossible-date'],
    ['spring 1900', 'unrecognised-date'],
    ['JAN 1, 1900', 'unrecognised-date'],
    ['12 1900', 'unrecognised-date'],
    ['BET 1900', 'unrecognised-date'],
    ['ABT', 'unrecognised-date'],
    ['14 NSN 5614', 'unrecognised-date'],
    ['', 'unrecognised-date'],
  ])('keeps %s as a phrase, with the warning %s', (text, warning) => {
    expect(parseDate(text)).toEqual({
      date: { kind: 'phrase', phrase: text.trim(), original: text },
      warning,
    })
  })

  it.each(['29 FEB 2000', '@#DJULIAN@ 29 FEB 1900'])('accepts the leap day %s', (text) => {
    expect(parseDate(text).warning).toBeUndefined()
  })
})

// --- Sorting ---

describe('sort keys', () => {
  it('sorts a partial date at the start of its period', () => {
    expect(key('1900')).toBe(key('1 JAN 1900'))
    expect(key('MAR 1900')).toBe(key('1 MAR 1900'))
  })

  it('sorts approximate and interpreted dates as the date itself', () => {
    for (const text of ['ABT 1900', 'CAL 1900', 'EST 1900', 'INT 1900 (the flood year)']) {
      expect(key(text), text).toBe(key('1900'))
    }
  })

  it('sorts BEF just before its date', () => {
    expect(key('BEF 1900')).toBeLessThan(key('1 JAN 1900'))
    expect(key('BEF 1900')).toBeGreaterThan(key('31 DEC 1899'))
  })

  it('sorts AFT just after the whole of its date', () => {
    expect(key('AFT 1900')).toBeGreaterThan(key('31 DEC 1900'))
    expect(key('AFT 1900')).toBeLessThan(key('1 JAN 1901'))
    expect(key('AFT MAR 1900')).toBeGreaterThan(key('31 MAR 1900'))
    expect(key('AFT MAR 1900')).toBeLessThan(key('1 APR 1900'))
  })

  it('sorts ranges and periods by where they start', () => {
    expect(key('BET 1890 AND 1900')).toBe(key('1890'))
    expect(key('FROM 1890 TO 1900')).toBe(key('1890'))
    expect(key('FROM 1890')).toBe(key('1890'))
    expect(key('TO 1900')).toBe(key('1900'))
  })

  it('puts a mixed list in time order', () => {
    const texts = ['AFT 1900', '1 JAN 1900', 'BEF 1900', '31 DEC 1899', 'MAR 1900', '44 BCE']
    expect([...texts].sort((a, b) => key(a) - key(b))).toEqual([
      '44 BCE',
      '31 DEC 1899',
      'BEF 1900',
      '1 JAN 1900',
      'MAR 1900',
      'AFT 1900',
    ])
  })

  it('sorts years before the common era backwards', () => {
    expect(key('45 BCE')).toBeLessThan(key('44 BCE'))
    expect(key('1 BCE')).toBeLessThan(key('1'))
  })

  it('converts Julian dates to Gregorian for sorting', () => {
    // When the British calendar changed, 2 September (Julian) was followed by 14 September.
    expect(key('@#DJULIAN@ 2 SEP 1752') + 1).toBe(key('14 SEP 1752'))
    expect(key('@#DJULIAN@ 11 FEB 1731/32')).toBe(key('22 FEB 1732'))
  })

  it('sorts a dual year by its later year', () => {
    expect(key('15 MAR 1700/01')).toBe(key('15 MAR 1701'))
  })

  it.each(['@#DHEBREW@ 14 NSN 5614', '@#DFRENCH R@ 12 BRUM 2', '(the flood year)'])(
    'gives %s no sort key',
    (text) => {
      expect(parsed(text).sortKey).toBeUndefined()
    },
  )

  it('gives an unreadable date no sort key', () => {
    expect(parseDate('spring 1900').date.sortKey).toBeUndefined()
  })
})

// --- Display ---

describe('formatDate', () => {
  it.each([
    ['12 APR 1725', '12 April 1725'],
    ['MAR 1752', 'March 1752'],
    ['1728', '1728'],
    ['ABT 1890', 'about 1890'],
    ['CAL 1890', 'calculated 1890'],
    ['EST 1890', 'estimated 1890'],
    ['BEF MAR 1890', 'before March 1890'],
    ['AFT 1890', 'after 1890'],
    ['BET 1890 AND 1895', 'between 1890 and 1895'],
    ['FROM 1890 TO 1895', 'from 1890 to 1895'],
    ['FROM 1890', 'from 1890'],
    ['TO 1895', 'to 1895'],
    ['15 MAR 1700/01', '15 March 1700/01'],
    ['@#DJULIAN@ 1 JAN 1700', '1 January 1700 (Julian)'],
    ['HEBREW 14 NSN 5614', '14 Nisan 5614 (Hebrew)'],
    ['@#DFRENCH R@ 12 BRUM 2', '12 Brumaire year 2 (French Republican)'],
    ['44 B.C.', '44 BCE'],
    ['INT 1825 (shortly after the mill fire)', '1825 (shortly after the mill fire)'],
    ['(during the great frost)', 'during the great frost'],
  ])('shows %s as "%s"', (text, expected) => {
    expect(formatDate(parsed(text))).toBe(expected)
  })

  it('shows an unreadable date as it was written', () => {
    expect(formatDate(parseDate('spring 1900').date)).toBe('spring 1900')
  })
})

// --- Writing ---

describe('writeDate: GEDCOM 5.5.1', () => {
  it.each([
    ['abt 12 march 1890', 'ABT 12 MAR 1890'],
    ['Between 1890 and 1895', 'BET 1890 AND 1895'],
    ['FROM 1890', 'FROM 1890'],
    ['GREGORIAN 1 JAN 1900', '1 JAN 1900'],
    ['JULIAN 5 JAN 1850', '@#DJULIAN@ 5 JAN 1850'],
    ['HEBREW 14 NSN 5614', '@#DHEBREW@ 14 NSN 5614'],
    ['FRENCH_R 12 BRUM 2', '@#DFRENCH R@ 12 BRUM 2'],
    ['44 BCE', '44 B.C.'],
    ['15 MAR 1700/1701', '15 MAR 1700/01'],
    ['INT 1825 (shortly after the mill fire)', 'INT 1825 (shortly after the mill fire)'],
    ['(during the great frost)', '(during the great frost)'],
  ])('writes %s as %s', (text, expected) => {
    expect(writeDate(parsed(text), '5.5.1')).toEqual({ value: expected })
  })

  it('writes a GEDCOM 7 date with a PHRASE as an interpreted date', () => {
    expect(writeDate(parsed('1915', 'the long frost'), '5.5.1')).toEqual({
      value: 'INT 1915 (the long frost)',
    })
  })

  it('writes an unreadable date as a phrase, so the file stays valid', () => {
    expect(writeDate(parseDate('spring 1900').date, '5.5.1')).toEqual({ value: '(spring 1900)' })
  })

  it('writes a range with a phrase without the phrase, which 5.5.1 cannot hold', () => {
    expect(writeDate(parsed('BET 1900 AND 1910', 'the war years'), '5.5.1')).toEqual({
      value: 'BET 1900 AND 1910',
    })
  })
})

describe('writeDate: GEDCOM 7.0', () => {
  it.each([
    ['@#DJULIAN@ 5 JAN 1850', { value: 'JULIAN 5 JAN 1850' }],
    ['@#DFRENCH R@ 12 BRUM 2', { value: 'FRENCH_R 12 BRUM 2' }],
    ['44 B.C.', { value: '44 BCE' }],
    ['BET 1890 AND 1895', { value: 'BET 1890 AND 1895' }],
    [
      'INT 1825 (shortly after the mill fire)',
      { value: '1825', phrase: 'shortly after the mill fire' },
    ],
    ['(during the great frost)', { value: '', phrase: 'during the great frost' }],
    // GEDCOM 7 has no dual years: it writes the later year, with the dual form as the phrase.
    ['15 MAR 1700/01', { value: '15 MAR 1701', phrase: '15 March 1700/01' }],
  ])('writes %s', (text, expected) => {
    expect(writeDate(parsed(text), '7.0')).toEqual(expected)
  })
})

describe('round trip', () => {
  const FORMS = [
    '12 APR 1725',
    'MAR 1752',
    '1728',
    'ABT 1705',
    'CAL 1706',
    'EST 1702',
    'BEF 1760',
    'AFT 1790',
    'BET 1727 AND 1730',
    'FROM 1750 TO 1785',
    'FROM 1788',
    'TO 1800',
    '15 MAR 1700/01',
    '@#DJULIAN@ 2 SEP 1752',
    '@#DHEBREW@ 14 NSN 5614',
    '@#DFRENCH R@ 12 BRUM 2',
    'BET @#DJULIAN@ 1700 AND @#DJULIAN@ 1701',
    '44 B.C.',
    'INT 1825 (shortly after the mill fire)',
    '(during the great frost)',
  ]

  it.each(FORMS)('%s survives writing as 5.5.1 and reading again', (text) => {
    const date = parsed(text)
    const written = writeDate(date, '5.5.1')
    expect(shape(parsed(written.value))).toEqual(shape(date))
  })

  it.each(FORMS.filter((text) => !text.includes('/')))(
    '%s survives writing as 7.0 and reading again',
    (text) => {
      const date = parsed(text)
      const written = writeDate(date, '7.0')
      expect(shape(parsed(written.value, written.phrase))).toEqual(shape(date))
    },
  )
})

// --- Schema ---

describe('genealogicalDateSchema', () => {
  it('accepts every date the parser produces, readable or not', () => {
    for (const text of ['12 APR 1725', 'BET 1727 AND 1730', 'FROM 1788', '44 BCE', 'spring 1900']) {
      const { date } = parseDate(text)
      expect(genealogicalDateSchema.parse(date), text).toEqual(date)
    }
  })

  it.each([
    ['a range with no end', { kind: 'between', from: gregorian(1900), original: 'x' }],
    ['a period with neither end', { kind: 'period', original: 'x' }],
    ['a month that does not exist', { kind: 'date', date: gregorian(1900, 14), original: 'x' }],
    ['a day that does not exist', { kind: 'date', date: gregorian(1900, 1, 32), original: 'x' }],
    ['an unknown calendar', { kind: 'date', date: { calendar: 'roman', year: 1 }, original: 'x' }],
    ['a phrase date with no phrase', { kind: 'phrase', original: 'x' }],
    ['a missing original', { kind: 'date', date: gregorian(1900) }],
  ])('rejects %s', (_case, value) => {
    expect(genealogicalDateSchema.safeParse(value).success).toBe(false)
  })
})
