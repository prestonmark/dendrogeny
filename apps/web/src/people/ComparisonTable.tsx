import type { ReactNode } from 'react'
import type { ComparedRow } from './merge-comparison.ts'

/** Two records of one person side by side, a row for each kind of detail (#201, #203). */
export function ComparisonTable({
  heads,
  rows,
}: {
  /** What stands above each record. */
  heads: readonly [ReactNode, ReactNode]
  rows: readonly ComparedRow[]
}) {
  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-surface">
      <table className="w-full table-fixed border-collapse text-left text-ink">
        <thead>
          <tr className="align-top">
            <th scope="col" aria-label="Detail" className="w-20 p-3 sm:w-28" />
            {heads.map((head, column) => (
              <th key={column} scope="col" className="p-3 font-normal wrap-break-word">
                {head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ title, cells }) => (
            <tr key={title} className="border-t border-line align-baseline">
              <th scope="row" className="p-3 text-sm font-semibold wrap-break-word">
                {title}
              </th>
              {cells.map((items, column) => (
                <td key={column} className="p-3 wrap-break-word">
                  {items.length === 0 ? (
                    <span className="text-quiet">None</span>
                  ) : items.length === 1 ? (
                    items[0]
                  ) : (
                    <ul className="flex flex-col gap-1.5">
                      {items.map((item, index) => (
                        <li key={index}>{item}</li>
                      ))}
                    </ul>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
