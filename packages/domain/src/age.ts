import type { DatePoint, GenealogicalDate } from './dates.ts'

/**
 * Age at an event, for the person page's timeline (#86). Only single dates give an age:
 * before, after, between, period and phrase dates say too little. Hebrew and French
 * Republican years aren't ours, so they give none either.
 */

export interface Age {
  years: number
  /** True when the dates don't pin the age down, such as years alone or "about 1850". */
  approximate: boolean
}

type SingleDate = Extract<GenealogicalDate, { date: DatePoint }>

function single(date: GenealogicalDate): SingleDate | undefined {
  switch (date.kind) {
    case 'date':
    case 'about':
    case 'calculated':
    case 'estimated':
      return date
    default:
      return undefined
  }
}

/** The year counted without a gap at zero, or undefined for calendars that aren't ours. */
function modernYear(point: DatePoint): number | undefined {
  if (point.calendar !== 'gregorian' && point.calendar !== 'julian') return undefined
  // 1700/01 was written so in the old style; its modern year is the later one.
  const year = point.dualYear ? point.year + 1 : point.year
  return point.bce ? 1 - year : year
}

/** Whole years from `birth` to `at`, or undefined when they can't be worked out. */
export function ageAt(birth: GenealogicalDate, at: GenealogicalDate): Age | undefined {
  const [from, to] = [single(birth), single(at)]
  if (!from || !to) return undefined
  const [fromYear, toYear] = [modernYear(from.date), modernYear(to.date)]
  if (fromYear === undefined || toYear === undefined) return undefined

  let years = toYear - fromYear
  let approximate =
    from.kind !== 'date' || to.kind !== 'date' || from.date.calendar !== to.date.calendar
  const [fromMonth, toMonth] = [from.date.month, to.date.month]
  if (fromMonth === undefined || toMonth === undefined) {
    approximate = true
  } else if (fromMonth !== toMonth) {
    if (toMonth < fromMonth) years -= 1
  } else {
    const [fromDay, toDay] = [from.date.day, to.date.day]
    if (fromDay === undefined || toDay === undefined) approximate = true
    else if (toDay < fromDay) years -= 1
  }

  return years < 0 ? undefined : { years, approximate }
}
