import { z } from 'zod'

/**
 * Dates as genealogists write them: exact or partial, approximate, before or after, ranges,
 * periods and free-text phrases, in four calendars. GEDCOM's date syntax is also the text
 * format for typing dates, so it lives here rather than in packages/gedcom.
 */

export const CALENDARS = ['gregorian', 'julian', 'hebrew', 'french-republican'] as const
export type Calendar = (typeof CALENDARS)[number]

const MONTH_CODES: Record<Calendar, readonly string[]> = {
  gregorian: ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'],
  julian: ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'],
  hebrew: [
    'TSH',
    'CSH',
    'KSL',
    'TVT',
    'SHV',
    'ADR',
    'ADS',
    'NSN',
    'IYR',
    'SVN',
    'TMZ',
    'AAV',
    'ELL',
  ],
  'french-republican': [
    'VEND',
    'BRUM',
    'FRIM',
    'NIVO',
    'PLUV',
    'VENT',
    'GERM',
    'FLOR',
    'PRAI',
    'MESS',
    'THER',
    'FRUC',
    'COMP',
  ],
}

const ENGLISH_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

const MONTH_NAMES: Record<Calendar, readonly string[]> = {
  gregorian: ENGLISH_MONTHS,
  julian: ENGLISH_MONTHS,
  hebrew: [
    'Tishrei',
    'Cheshvan',
    'Kislev',
    'Tevet',
    'Shevat',
    'Adar',
    'Adar II',
    'Nisan',
    'Iyar',
    'Sivan',
    'Tammuz',
    'Av',
    'Elul',
  ],
  'french-republican': [
    'Vendémiaire',
    'Brumaire',
    'Frimaire',
    'Nivôse',
    'Pluviôse',
    'Ventôse',
    'Germinal',
    'Floréal',
    'Prairial',
    'Messidor',
    'Thermidor',
    'Fructidor',
    'complementary days',
  ],
}

// --- Schema ---

export const datePointSchema = z
  .object({
    calendar: z.enum(CALENDARS),
    year: z.number().int().min(1).max(9999),
    month: z.number().int().min(1).max(13).optional(),
    day: z.number().int().min(1).max(31).optional(),
    /** Written with the following year too, such as 1700/01; the later year is the modern one. */
    dualYear: z.literal(true).optional(),
    /** Before the common era. */
    bce: z.literal(true).optional(),
  })
  .refine(
    (point) => point.month === undefined || point.month <= MONTH_CODES[point.calendar].length,
    {
      error: 'This calendar has no such month',
    },
  )
  .refine((point) => point.day === undefined || point.month !== undefined, {
    error: 'A day needs a month',
  })

export type DatePoint = z.infer<typeof datePointSchema>

const common = {
  /** The text exactly as it was written. */
  original: z.string().max(500),
  /** Days since a fixed point (the Julian Day Number), for sorting. Absent when unknown. */
  sortKey: z.number().optional(),
}

const singleDate = z.object({
  kind: z.enum(['date', 'about', 'calculated', 'estimated', 'before', 'after']),
  date: datePointSchema,
  phrase: z.string().max(500).optional(),
  ...common,
})

const betweenDates = z.object({
  kind: z.literal('between'),
  from: datePointSchema,
  to: datePointSchema,
  phrase: z.string().max(500).optional(),
  ...common,
})

const period = z
  .object({
    kind: z.literal('period'),
    from: datePointSchema.optional(),
    to: datePointSchema.optional(),
    phrase: z.string().max(500).optional(),
    ...common,
  })
  .refine((value) => value.from !== undefined || value.to !== undefined, {
    error: 'A period needs a start or an end',
  })

const phraseOnly = z.object({
  kind: z.literal('phrase'),
  phrase: z.string().max(500),
  ...common,
})

export const genealogicalDateSchema = z.union([singleDate, betweenDates, period, phraseOnly])

export type GenealogicalDate = z.infer<typeof genealogicalDateSchema>

export type DateWarning = 'unrecognised-date' | 'impossible-date' | 'unsupported-calendar'

export interface ParsedDate {
  date: GenealogicalDate
  warning?: DateWarning
}

// --- Reading ---

type PointResult = { ok: true; point: DatePoint } | { ok: false; warning: DateWarning }

const QUALIFIERS: Record<string, 'about' | 'calculated' | 'estimated' | 'before' | 'after'> = {
  ABT: 'about',
  ABOUT: 'about',
  CAL: 'calculated',
  CALCULATED: 'calculated',
  EST: 'estimated',
  ESTIMATED: 'estimated',
  BEF: 'before',
  BEFORE: 'before',
  AFT: 'after',
  AFTER: 'after',
}

/**
 * Reads a GEDCOM date. Both the 5.5.1 and 7.0 spellings are accepted in any file, along with
 * common deviations. `phrase` is GEDCOM 7's separate PHRASE. Anything unreadable becomes a
 * phrase date with a warning, never an error.
 */
export function parseDate(text: string, phrase?: string): ParsedDate {
  const original = text
  const trimmed = text.trim()
  const extraPhrase = phrase?.trim() === '' ? undefined : phrase?.trim()

  if (trimmed === '') {
    if (extraPhrase !== undefined)
      return { date: { kind: 'phrase', phrase: extraPhrase, original } }
    return unreadable(original, 'unrecognised-date')
  }

  const inParentheses = /^\((.*)\)$/s.exec(trimmed)
  if (inParentheses) {
    return { date: { kind: 'phrase', phrase: (inParentheses[1] ?? '').trim(), original } }
  }

  const interpreted = /^INT\.?\s+(.*?)\s*\((.*)\)$/is.exec(trimmed)
  if (interpreted) {
    const point = parsePoint(interpreted[1] ?? '')
    if (!point.ok) return unreadable(original, point.warning)
    return finish({
      kind: 'date',
      date: point.point,
      phrase: (interpreted[2] ?? '').trim(),
      original,
    })
  }

  const normal = trimmed.toUpperCase().replace(/\s+/g, ' ')
  const between = /^(?:BET|BETWEEN)\.? (.+?) AND (.+)$/.exec(normal)
  const fromTo = /^FROM (.+?) TO (.+)$/.exec(normal)
  const from = /^FROM (.+)$/.exec(normal)
  const to = /^TO (.+)$/.exec(normal)
  const qualified = /^([A-Z]+)\.? (.+)$/.exec(normal)
  const qualifier = qualified ? QUALIFIERS[qualified[1] ?? ''] : undefined

  let result: ParsedDate
  if (between) {
    result = range('between', between[1], between[2], original)
  } else if (fromTo) {
    result = range('period', fromTo[1], fromTo[2], original)
  } else if (from) {
    result = range('period', from[1], undefined, original)
  } else if (to) {
    result = range('period', undefined, to[1], original)
  } else if (qualified && qualifier) {
    const point = parsePoint(qualified[2] ?? '')
    result = point.ok
      ? { date: { kind: qualifier, date: point.point, original } }
      : unreadable(original, point.warning)
  } else {
    const point = parsePoint(normal)
    result = point.ok
      ? { date: { kind: 'date', date: point.point, original } }
      : unreadable(original, point.warning)
  }

  if (result.warning) return result
  if (extraPhrase !== undefined && result.date.kind !== 'phrase') {
    result.date.phrase = extraPhrase
  }
  return finish(result.date)
}

function range(
  kind: 'between' | 'period',
  fromText: string | undefined,
  toText: string | undefined,
  original: string,
): ParsedDate {
  const from = fromText === undefined ? undefined : parsePoint(fromText)
  const to = toText === undefined ? undefined : parsePoint(toText)
  if (from && !from.ok) return unreadable(original, from.warning)
  if (to && !to.ok) return unreadable(original, to.warning)
  if (kind === 'between') {
    if (!from || !to) return unreadable(original, 'unrecognised-date')
    return { date: { kind, from: from.point, to: to.point, original } }
  }
  const date: Extract<GenealogicalDate, { kind: 'period' }> = { kind, original }
  if (from) date.from = from.point
  if (to) date.to = to.point
  return { date }
}

function finish(date: GenealogicalDate): ParsedDate {
  const sortKey = sortKeyOf(date)
  if (sortKey !== undefined) date.sortKey = sortKey
  return { date }
}

function unreadable(original: string, warning: DateWarning): ParsedDate {
  return { date: { kind: 'phrase', phrase: original.trim(), original }, warning }
}

const ESCAPES: Record<string, Calendar | undefined> = {
  GREGORIAN: 'gregorian',
  JULIAN: 'julian',
  HEBREW: 'hebrew',
  'FRENCH R': 'french-republican',
}

const KEYWORDS: Record<string, Calendar | undefined> = {
  GREGORIAN: 'gregorian',
  JULIAN: 'julian',
  HEBREW: 'hebrew',
  FRENCH_R: 'french-republican',
}

/** One date: an optional calendar, then `[[day] month] year`, then an optional era. */
function parsePoint(text: string): PointResult {
  let rest = text.trim().toUpperCase().replace(/\s+/g, ' ')
  let calendar: Calendar = 'gregorian'

  const escape = /^@#D([^@]*)@ ?/.exec(rest)
  const keyword = /^([A-Z_][A-Z0-9_]*) /.exec(rest)
  if (escape) {
    const named = ESCAPES[(escape[1] ?? '').trim()]
    if (!named) return { ok: false, warning: 'unsupported-calendar' }
    calendar = named
    rest = rest.slice(escape[0].length)
  } else if (keyword && KEYWORDS[keyword[1] ?? '']) {
    calendar = KEYWORDS[keyword[1] ?? ''] ?? calendar
    rest = rest.slice(keyword[0].length)
  } else if (keyword?.[1]?.startsWith('_')) {
    return { ok: false, warning: 'unsupported-calendar' }
  }

  let bce = false
  const era = / B\.?C\.?(?:E\.?)?$/.exec(rest)
  if (era) {
    bce = true
    rest = rest.slice(0, era.index)
  }

  const tokens = rest.split(' ').filter(Boolean)
  if (tokens.length === 0 || tokens.length > 3) return { ok: false, warning: 'unrecognised-date' }

  const yearMatch = /^(\d{1,4})(?:\/(\d{1,4}))?$/.exec(tokens.at(-1) ?? '')
  if (!yearMatch) return { ok: false, warning: 'unrecognised-date' }
  const year = Number(yearMatch[1])
  if (year < 1) return { ok: false, warning: 'unrecognised-date' }

  const point: DatePoint = { calendar, year }
  const second = yearMatch[2]
  if (second !== undefined) {
    const followsOn = Number(second) === (year + 1) % 10 ** second.length
    if (!followsOn || (calendar !== 'gregorian' && calendar !== 'julian')) {
      return { ok: false, warning: 'unrecognised-date' }
    }
    point.dualYear = true
  }
  if (bce) point.bce = true

  if (tokens.length >= 2) {
    const month = monthNumber(calendar, tokens.at(-2) ?? '')
    if (month === undefined) return { ok: false, warning: 'unrecognised-date' }
    point.month = month
  }
  if (tokens.length === 3) {
    if (!/^\d{1,2}$/.test(tokens[0] ?? '')) return { ok: false, warning: 'unrecognised-date' }
    point.day = Number(tokens[0])
    if (point.day < 1 || point.day > daysInMonth(point)) {
      return { ok: false, warning: 'impossible-date' }
    }
  }
  return { ok: true, point }
}

function monthNumber(calendar: Calendar, token: string): number | undefined {
  const name = token.replace(/\.$/, '')
  const index = MONTH_CODES[calendar].indexOf(name)
  if (index >= 0) return index + 1
  if (calendar === 'gregorian' || calendar === 'julian') {
    const full = ENGLISH_MONTHS.findIndex((month) => month.toUpperCase() === name)
    if (full >= 0) return full + 1
  }
  return undefined
}

function daysInMonth(point: DatePoint): number {
  const month = point.month ?? 1
  if (point.calendar === 'hebrew') return 30
  if (point.calendar === 'french-republican') return month === 13 ? 6 : 30
  if (month === 2) return isLeapYear(point) ? 29 : 28
  return [4, 6, 9, 11].includes(month) ? 30 : 31
}

function isLeapYear(point: DatePoint): boolean {
  const year = astronomicalYear(point)
  if (point.calendar === 'julian') return mod(year, 4) === 0
  return mod(year, 4) === 0 && (mod(year, 100) !== 0 || mod(year, 400) === 0)
}

// --- Sorting ---

/** The modern year number: the later year of a dual year, and year 0 for 1 BCE. */
function astronomicalYear(point: DatePoint): number {
  const year = point.dualYear ? point.year + 1 : point.year
  return point.bce ? 1 - year : year
}

function isSortable(point: DatePoint | undefined): boolean {
  return point === undefined || point.calendar === 'gregorian' || point.calendar === 'julian'
}

/** Julian Day Number of a Gregorian or Julian date (Fliegel and Van Flandern). */
function julianDay(calendar: Calendar, year: number, month: number, day: number): number {
  const a = Math.floor((14 - month) / 12)
  const y = year + 4800 - a
  const m = month + 12 * a - 3
  const days = day + Math.floor((153 * m + 2) / 5) + 365 * y + Math.floor(y / 4)
  if (calendar === 'julian') return days - 32083
  return days - Math.floor(y / 100) + Math.floor(y / 400) - 32045
}

function startOf(point: DatePoint): number {
  return julianDay(point.calendar, astronomicalYear(point), point.month ?? 1, point.day ?? 1)
}

function endOf(point: DatePoint): number {
  const year = astronomicalYear(point)
  if (point.day !== undefined) return startOf(point)
  if (point.month === 12) return julianDay(point.calendar, year + 1, 1, 1) - 1
  if (point.month !== undefined) return julianDay(point.calendar, year, point.month + 1, 1) - 1
  return julianDay(point.calendar, year + 1, 1, 1) - 1
}

/** The days a date covers, as Julian Day Numbers, and its modern year. */
export interface CoveredDays {
  first: number
  last: number
  year: number
}

/** The days a point covers: one, or all of its month or year. Undefined when it isn't sorted. */
export function coveredDays(point: DatePoint): CoveredDays | undefined {
  if (!isSortable(point)) return undefined
  return { first: startOf(point), last: endOf(point), year: astronomicalYear(point) }
}

function sortKeyOf(date: GenealogicalDate): number | undefined {
  switch (date.kind) {
    case 'phrase':
      return undefined
    case 'between':
    case 'period': {
      if (!isSortable(date.from) || !isSortable(date.to)) return undefined
      const start = date.from ?? date.to
      return start === undefined ? undefined : startOf(start)
    }
    default:
      if (!isSortable(date.date)) return undefined
      if (date.kind === 'before') return startOf(date.date) - 0.5
      if (date.kind === 'after') return endOf(date.date) + 0.5
      return startOf(date.date)
  }
}

// --- Display ---

const CALENDAR_LABELS: Record<Calendar, string> = {
  gregorian: '',
  julian: ' (Julian)',
  hebrew: ' (Hebrew)',
  'french-republican': ' (French Republican)',
}

/** The date in plain English, such as "about March 1890" or "between 1890 and 1895". */
export function formatDate(date: GenealogicalDate): string {
  if (date.kind === 'phrase') return date.phrase
  const text = formatBody(date)
  return date.phrase === undefined ? text : `${text} (${date.phrase})`
}

function formatBody(date: Exclude<GenealogicalDate, { kind: 'phrase' }>): string {
  switch (date.kind) {
    case 'between':
      return `between ${formatPoint(date.from)} and ${formatPoint(date.to)}`
    case 'period':
      return [
        date.from && `from ${formatPoint(date.from)}`,
        date.to && `to ${formatPoint(date.to)}`,
      ]
        .filter(Boolean)
        .join(' ')
    case 'date':
      return formatPoint(date.date)
    default:
      return `${date.kind} ${formatPoint(date.date)}`
  }
}

function formatPoint(point: DatePoint): string {
  const year =
    (point.calendar === 'french-republican' ? `year ${point.year}` : String(point.year)) +
    (point.dualYear ? `/${dualSuffix(point.year)}` : '') +
    (point.bce ? ' BCE' : '')
  const month = point.month === undefined ? undefined : MONTH_NAMES[point.calendar][point.month - 1]
  return (
    [point.day, month, year].filter((part) => part !== undefined).join(' ') +
    CALENDAR_LABELS[point.calendar]
  )
}

function dualSuffix(year: number): string {
  return String((year + 1) % 100).padStart(2, '0')
}

// --- Writing ---

export interface WrittenDate {
  /** The DATE line's value. */
  value: string
  /** GEDCOM 7's PHRASE, when there is one. GEDCOM 5.5.1 keeps phrases in the value. */
  phrase?: string
}

const QUALIFIER_CODES = {
  about: 'ABT',
  calculated: 'CAL',
  estimated: 'EST',
  before: 'BEF',
  after: 'AFT',
} as const

/** Writes a date in GEDCOM 5.5.1 or 7.0 form. */
export function writeDate(date: GenealogicalDate, version: '5.5.1' | '7.0'): WrittenDate {
  if (version === '5.5.1') {
    if (date.kind === 'phrase') return { value: `(${date.phrase})` }
    const value = writeBody(date, writePoint551)
    // 5.5.1 can only attach a phrase to a single exact date, as an interpreted date.
    if (date.kind === 'date' && date.phrase !== undefined) {
      return { value: `INT ${value} (${date.phrase})` }
    }
    return { value }
  }

  if (date.kind === 'phrase') return { value: '', phrase: date.phrase }
  const value = writeBody(date, writePoint70)
  // GEDCOM 7 has no dual years; it suggests keeping the dual form as the phrase.
  const phrase = date.phrase ?? (hasDualYear(date) ? formatDate(date) : undefined)
  return phrase === undefined ? { value } : { value, phrase }
}

function writeBody(
  date: Exclude<GenealogicalDate, { kind: 'phrase' }>,
  writePoint: (point: DatePoint) => string,
): string {
  switch (date.kind) {
    case 'date':
      return writePoint(date.date)
    case 'between':
      return `BET ${writePoint(date.from)} AND ${writePoint(date.to)}`
    case 'period':
      return [date.from && `FROM ${writePoint(date.from)}`, date.to && `TO ${writePoint(date.to)}`]
        .filter(Boolean)
        .join(' ')
    default:
      return `${QUALIFIER_CODES[date.kind]} ${writePoint(date.date)}`
  }
}

const ESCAPE_PREFIXES: Record<Calendar, string> = {
  gregorian: '',
  julian: '@#DJULIAN@ ',
  hebrew: '@#DHEBREW@ ',
  'french-republican': '@#DFRENCH R@ ',
}

const KEYWORD_PREFIXES: Record<Calendar, string> = {
  gregorian: '',
  julian: 'JULIAN ',
  hebrew: 'HEBREW ',
  'french-republican': 'FRENCH_R ',
}

function writePoint551(point: DatePoint): string {
  const year = String(point.year) + (point.dualYear ? `/${dualSuffix(point.year)}` : '')
  return ESCAPE_PREFIXES[point.calendar] + dayMonthYear(point, year) + (point.bce ? ' B.C.' : '')
}

function writePoint70(point: DatePoint): string {
  const year = String(point.dualYear ? point.year + 1 : point.year)
  return KEYWORD_PREFIXES[point.calendar] + dayMonthYear(point, year) + (point.bce ? ' BCE' : '')
}

function dayMonthYear(point: DatePoint, year: string): string {
  const month = point.month === undefined ? undefined : MONTH_CODES[point.calendar][point.month - 1]
  return [point.day, month, year].filter((part) => part !== undefined).join(' ')
}

function hasDualYear(date: Exclude<GenealogicalDate, { kind: 'phrase' }>): boolean {
  const points = 'date' in date ? [date.date] : [date.from, date.to]
  return points.some((point) => point?.dualYear === true)
}

function mod(value: number, divisor: number): number {
  return ((value % divisor) + divisor) % divisor
}
