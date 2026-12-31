import type { ImportJobReport } from '@dendrogeny/domain'
import { gedcomProblemMeaning, importWarningMeaning } from '@dendrogeny/gedcom'
import { useId } from 'react'

type CodeCount = ImportJobReport['warnings'][number]

/**
 * What an import did, from its stored report: counts, codes and line numbers only, never
 * text from the file (ADR 0005).
 */
export function ImportReport({ report }: { report: ImportJobReport }) {
  const { counts } = report
  return (
    <div className="flex flex-col gap-4">
      <CountTable
        caption="Imported"
        rows={[
          ['People', counts.people],
          ['Families', counts.families],
          ['Sources', counts.sources],
          ['Citations', counts.citations],
          ['Notes', counts.notes],
        ]}
      />

      {report.restrictedRecords > 0 && (
        <p className="text-ink">
          {report.restrictedRecords === 1
            ? '1 record was'
            : `${String(report.restrictedRecords)} records were`}{' '}
          marked private in the old program. Here every member of the tree can see them.
        </p>
      )}

      <CodeList title="Warnings" items={report.warnings} meaning={importWarningMeaning}>
        <p className="text-quiet">No warnings.</p>
      </CodeList>
      {report.problems.length > 0 && (
        <CodeList
          title="Problems reading the file"
          items={report.problems}
          meaning={gedcomProblemMeaning}
        />
      )}

      {report.keptRaw.length > 0 && (
        <CountTable
          caption="Kept as GEDCOM to write back on export"
          rows={report.keptRaw.map(({ tag, count }) => [tag, count] as const)}
        />
      )}
    </div>
  )
}

/** Counts with what each is of. */
export function CountTable({
  caption,
  rows,
}: {
  caption: string
  rows: readonly (readonly [string, number])[]
}) {
  return (
    <table className="w-full max-w-sm text-left">
      <caption className="mb-1 text-left font-medium text-ink">{caption}</caption>
      <tbody className="divide-y divide-line">
        {rows.map(([label, count]) => (
          <tr key={label}>
            <th scope="row" className="py-1 font-normal text-quiet">
              {label}
            </th>
            <td className="py-1 text-right tabular-nums text-ink">
              {count.toLocaleString('en-US')}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function CodeList({
  title,
  items,
  meaning,
  children,
}: {
  title: string
  items: CodeCount[]
  meaning: (code: string) => string | undefined
  /** Shown when there are no items. */
  children?: React.ReactNode
}) {
  const headingId = useId()
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <h4 id={headingId} className="font-medium text-ink">
        {title}
      </h4>
      {items.length === 0 ? (
        children
      ) : (
        <ul aria-labelledby={headingId} className="flex flex-col gap-2">
          {items.map((item) => {
            const words = meaning(item.code)
            return (
              <li key={item.code} className="text-ink">
                {words === undefined ? item.code : capitalise(words)}. {where(item)}.
                {words !== undefined && (
                  <>
                    {' '}
                    <code className="text-sm text-quiet">{item.code}</code>
                  </>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

/** How often, and on which lines: "6 times: lines 6, 8, 10, 12, 14 and more". */
function where({ count, lineNumbers }: CodeCount): string {
  const times = count === 1 ? 'Once' : `${String(count)} times`
  if (lineNumbers.length === 0) return times
  const more = count > lineNumbers.length ? ' and more' : ''
  const lines = lineNumbers.length === 1 && !more ? 'line' : 'lines'
  return `${times}: ${lines} ${lineNumbers.join(', ')}${more}`
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}
