import { describe, expect, it } from 'vitest'
import { ageAt } from './age.ts'
import { parseDate, type GenealogicalDate } from './dates.ts'

// Age at an event, for the person page's timeline (#86).

function date(text: string): GenealogicalDate {
  const result = parseDate(text)
  if (result.warning) throw new Error(`"${text}" gave the warning ${result.warning}`)
  return result.date
}

const age = (born: string, at: string) => ageAt(date(born), date(at))

describe('ageAt', () => {
  describe('is exact', () => {
    it('with full dates, counting birthdays', () => {
      expect(age('12 MAR 1850', '11 MAR 1884')).toEqual({ years: 33, approximate: false })
      expect(age('12 MAR 1850', '12 MAR 1884')).toEqual({ years: 34, approximate: false })
    })

    it('with months alone, when they differ', () => {
      expect(age('MAR 1850', 'JUN 1884')).toEqual({ years: 34, approximate: false })
      expect(age('JUN 1850', 'MAR 1884')).toEqual({ years: 33, approximate: false })
    })

    it('under a year', () => {
      expect(age('12 MAR 1850', '1 SEP 1850')).toEqual({ years: 0, approximate: false })
    })

    it('across the old style of writing years, using the modern year', () => {
      expect(age('15 MAR 1700/01', '15 MAR 1731')).toEqual({ years: 30, approximate: false })
    })
  })

  describe('is approximate', () => {
    it('with years alone', () => {
      expect(age('1850', '1884')).toEqual({ years: 34, approximate: true })
    })

    it('with the same month and no day', () => {
      expect(age('MAR 1850', 'MAR 1884')).toEqual({ years: 34, approximate: true })
    })

    it('when only one date has a month', () => {
      expect(age('MAR 1752', '1820')).toEqual({ years: 68, approximate: true })
    })

    it('with about, calculated or estimated dates', () => {
      expect(age('ABT 1850', '12 MAR 1884')).toEqual({ years: 34, approximate: true })
      expect(age('12 MAR 1850', 'CAL 1884')).toEqual({ years: 34, approximate: true })
      expect(age('EST 1850', '1884')).toEqual({ years: 34, approximate: true })
    })

    it('when the dates are in different calendars', () => {
      expect(age('@#DJULIAN@ 2 SEP 1752', '2 SEP 1800')).toEqual({ years: 48, approximate: true })
    })
  })

  describe("can't be worked out", () => {
    it('from before, after, between, period or phrase dates', () => {
      expect(age('BEF 1850', '1884')).toBeUndefined()
      expect(age('1850', 'AFT 1884')).toBeUndefined()
      expect(age('BET 1848 AND 1852', '1884')).toBeUndefined()
      expect(age('1850', 'FROM 1880 TO 1885')).toBeUndefined()
      expect(age('1850', '(in the great frost)')).toBeUndefined()
    })

    it('in calendars whose years are not ours', () => {
      expect(age('@#DHEBREW@ 5610', '1884')).toBeUndefined()
      expect(age('1790', '@#DFRENCH R@ 8')).toBeUndefined()
    })

    it('for an event before the birth', () => {
      expect(age('12 MAR 1850', '11 MAR 1850')).toBeUndefined()
      expect(age('1850', '1849')).toBeUndefined()
    })
  })
})
