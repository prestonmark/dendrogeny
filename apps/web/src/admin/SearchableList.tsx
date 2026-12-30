import { useId, useState, type ReactNode } from 'react'
import { Loading } from '../brand/Loading.tsx'
import { LoadError } from '../shell/page.tsx'
import { FIELD, LABEL } from '../ui.tsx'
import { count } from './admin.ts'

/**
 * A list for the admin, once every page has loaded, with a search box that narrows it in the
 * browser (#125). The search stays out of the address: it may be part of an email, and
 * browser history is kept on disk (ADR 0010).
 */
export function SearchableList<T>({
  items,
  isError,
  error,
  retry,
  noun,
  searchLabel,
  textOf,
  keyOf,
  children,
}: {
  /** Every item, sorted; undefined while pages are loading. */
  items: T[] | undefined
  isError: boolean
  error: unknown
  retry: () => void
  /** Such as "user", for "6 users" and the list's name. */
  noun: string
  searchLabel: string
  /** The text a search looks in, or undefined for none. */
  textOf: (item: T) => string | undefined
  keyOf: (item: T) => string
  /** One item's content. */
  children: (item: T) => ReactNode
}) {
  const [search, setSearch] = useState('')
  const searchId = useId()
  const plural = `${noun}s`
  const listName = `${noun[0]?.toUpperCase() ?? ''}${plural.slice(1)}`

  if (isError) return <LoadError error={error} what={`the ${plural}`} onRetry={retry} />
  if (items === undefined) return <Loading>Loading the {plural}…</Loading>

  const wanted = search.trim().toLowerCase()
  const shown =
    wanted === '' ? items : items.filter((item) => textOf(item)?.toLowerCase().includes(wanted))

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <label htmlFor={searchId} className={LABEL}>
          {searchLabel}
        </label>
        <input
          id={searchId}
          type="search"
          autoComplete="off"
          spellCheck={false}
          value={search}
          onChange={(event) => {
            setSearch(event.target.value)
          }}
          className={`${FIELD} sm:max-w-sm`}
        />
      </div>
      <p role="status" className="text-quiet">
        {wanted === ''
          ? count(items.length, noun)
          : `${String(shown.length)} of ${count(items.length, noun)}`}
      </p>
      {shown.length === 0 ? (
        <p className="text-ink">
          {wanted === '' ? `There are no ${plural} yet.` : `No ${plural} match your search.`}
        </p>
      ) : (
        <ul aria-label={listName} className="flex flex-col gap-3">
          {shown.map((item) => (
            <li
              key={keyOf(item)}
              className="flex flex-col gap-1 rounded-2xl border border-line bg-surface p-4"
            >
              {children(item)}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
