import { parseDate, type ParsedDate } from './dates.ts'

/**
 * Reads a date typed into a form. Everything parseDate reads is read the same way, and a few
 * everyday spellings it doesn't are read too: c., ca. and circa for about, the month before
 * the day ("March 12, 1850"), ordinal days, Sept, full stops after short months, and
 * year-month-day. Numeric dates such as 3/12/1850 are not guessed, because the order of day
 * and month is ambiguous. The text is always kept exactly as typed.
 */
export function parseTypedDate(text: string): ParsedDate {
  const direct = parseDate(text)
  if (!direct.warning) return direct

  const rewritten = rewrite(text)
  const parsed = parseDate(rewritten)
  if (parsed.warning) {
    // Shown as typed, not as rewritten, with what was wrong after rewriting.
    return {
      date: { kind: 'phrase', phrase: text.trim(), original: text },
      warning: parsed.warning,
    }
  }
  parsed.date.original = text
  return parsed
}

const MONTH =
  'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|' +
  'sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?'

const MONTH_CODES = [
  'JAN',
  'FEB',
  'MAR',
  'APR',
  'MAY',
  'JUN',
  'JUL',
  'AUG',
  'SEP',
  'OCT',
  'NOV',
  'DEC',
]

/** The text in parseDate's own spellings, where an everyday one is recognised. */
function rewrite(text: string): string {
  return (
    text
      .trim()
      // c. 1850, c1850, ca 1850, circa March 1850
      .replace(/^(?:circa|ca|c)(?:\.\s*|\s+|(?=\d))/i, 'ABT ')
      .replace(/,/g, ' ')
      // 3rd, 1st
      .replace(/\b(\d{1,2})(?:st|nd|rd|th)\b/gi, '$1')
      // Sept and Sept., Feb.
      .replace(/\bsept\b\.?/gi, 'SEP')
      .replace(new RegExp(`\\b(${MONTH})\\.`, 'gi'), '$1')
      // 1850-03-12 and 1850-03
      .replace(
        /\b(\d{4})-(\d{2})(?:-(\d{2}))?\b/g,
        (whole, year: string, month: string, day?: string) => {
          const code = MONTH_CODES[Number(month) - 1]
          if (code === undefined) return whole
          return day === undefined ? `${code} ${year}` : `${String(Number(day))} ${code} ${year}`
        },
      )
      .replace(/\s+/g, ' ')
      // March 12 1850
      .replace(new RegExp(`\\b(${MONTH}) (\\d{1,2}) (\\d{1,4})\\b`, 'gi'), '$2 $1 $3')
  )
}
