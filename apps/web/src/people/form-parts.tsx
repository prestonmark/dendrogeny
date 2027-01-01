import { IMPOSSIBLE_DATE, type readBack } from './person-form.ts'

// What the person form and the photo form share.

/** A secondary button, such as Add or Remove. */
export const SMALL_BUTTON =
  'min-h-11 self-start rounded-full border border-quiet bg-surface px-4 py-2 text-sm font-semibold text-ink hover:bg-highlight focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus'

export const FIELDSET = 'flex flex-col gap-4 rounded-2xl border border-line bg-surface p-5'
export const LEGEND = 'px-1 text-lg font-semibold text-ink'
export const HINT = 'text-sm text-quiet'
export const ERROR_TEXT = 'text-sm font-semibold text-danger'

/** How a typed date will be read, below its field. */
export function DateReadBack({ read }: { read: ReturnType<typeof readBack> }) {
  switch (read.kind) {
    case 'date':
      return <p className="text-sm text-ink">Reads as: {read.text}</p>
    case 'as-written':
      return (
        <p className={HINT}>We can&apos;t read this as a date, so it will be kept as written.</p>
      )
    case 'impossible':
      return <p className={ERROR_TEXT}>{IMPOSSIBLE_DATE}</p>
    case 'none':
      return null
  }
}
