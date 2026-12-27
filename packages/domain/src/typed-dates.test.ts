import { describe, expect, it } from 'vitest'
import { formatDate, parseDate } from './dates.ts'
import { parseTypedDate } from './typed-dates.ts'

// Dates as people type them into a form (#89): everything GEDCOM's syntax allows, as
// parseDate reads it, and a few everyday spellings it doesn't.

const reads = (text: string) => {
  const result = parseTypedDate(text)
  return { warning: result.warning, shown: formatDate(result.date) }
}

describe('parseTypedDate', () => {
  it('reads whatever parseDate reads, the same way', () => {
    for (const text of ['1850', 'abt 1850', '12 Mar 1850', 'bet 1850 and 1855', 'BEF 1850']) {
      expect(parseTypedDate(text)).toEqual(parseDate(text))
    }
  })

  it('reads c., ca. and circa as about', () => {
    expect(reads('c. 1850')).toEqual({ warning: undefined, shown: 'about 1850' })
    expect(reads('c1850')).toEqual({ warning: undefined, shown: 'about 1850' })
    expect(reads('ca 1850')).toEqual({ warning: undefined, shown: 'about 1850' })
    expect(reads('Circa March 1850')).toEqual({ warning: undefined, shown: 'about March 1850' })
  })

  it('reads the month before the day', () => {
    expect(reads('March 12, 1850')).toEqual({ warning: undefined, shown: '12 March 1850' })
    expect(reads('Mar 12 1850')).toEqual({ warning: undefined, shown: '12 March 1850' })
  })

  it('reads ordinal days, Sept, and full stops after short months', () => {
    expect(reads('3rd March 1850')).toEqual({ warning: undefined, shown: '3 March 1850' })
    expect(reads('March 1st, 1850')).toEqual({ warning: undefined, shown: '1 March 1850' })
    expect(reads('Sept 1850')).toEqual({ warning: undefined, shown: 'September 1850' })
    expect(reads('12 Feb. 1850')).toEqual({ warning: undefined, shown: '12 February 1850' })
  })

  it('reads year-month-day and year-month', () => {
    expect(reads('1850-03-12')).toEqual({ warning: undefined, shown: '12 March 1850' })
    expect(reads('1850-03')).toEqual({ warning: undefined, shown: 'March 1850' })
  })

  it('reads everyday spellings inside qualified dates and ranges', () => {
    expect(reads('before Sept 3rd, 1850')).toEqual({
      warning: undefined,
      shown: 'before 3 September 1850',
    })
    expect(reads('between March 1850 and Sept 1851')).toEqual({
      warning: undefined,
      shown: 'between March 1850 and September 1851',
    })
  })

  it('keeps the text exactly as typed', () => {
    expect(parseTypedDate('  March 12, 1850 ').date.original).toBe('  March 12, 1850 ')
  })

  it('keeps what it still cannot read as written, with the warning', () => {
    // Day and month order is ambiguous in numbers, so they are not guessed.
    expect(reads('3/12/1850')).toEqual({ warning: 'unrecognised-date', shown: '3/12/1850' })
    expect(reads('the 1850s')).toEqual({ warning: 'unrecognised-date', shown: 'the 1850s' })
    expect(reads('February 31, 1850')).toEqual({
      warning: 'impossible-date',
      shown: 'February 31, 1850',
    })
  })
})
