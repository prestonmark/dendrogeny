import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { FIELD, LABEL } from '../ui.tsx'

/**
 * Choosing something by typing part of its name: the ARIA combobox pattern, as a list with the
 * first match selected automatically. For people (#87), and for families and sources (#242).
 */

/** What a search found: the best matches, and how many there are in all. */
export interface Found<T> {
  items: readonly T[]
  total: number
}

/** What the status line calls what it finds. */
export interface FoundWords {
  /** Such as "No one found". */
  none: string
  /** Such as "1 person found". */
  one: string
  /** Such as "people". */
  many: string
  /** What to do when there are too many to show. */
  narrow: string
}

/** What the status line says about the matches. */
function statusText(query: string, shown: number, total: number, words: FoundWords): string {
  if (query.trim() === '') return ''
  if (total === 0) return words.none
  if (total > shown) {
    return `Showing ${String(shown)} of ${String(total)} ${words.many}. ${words.narrow}`
  }
  return total === 1 ? words.one : `${String(total)} ${words.many} found`
}

export function useCombobox<T>({
  search,
  source,
  words,
  onPick,
  onDismiss,
  initialQuery = '',
  textAfterPick = () => '',
}: {
  search: (query: string) => Found<T>
  /** What is searched: the same query is searched again only when this changes. */
  source: object
  words: FoundWords
  /** Called with what was chosen, after the box has emptied or shown its name. */
  onPick: (item: T) => void
  /** Called when Escape finds nothing left to close or clear. */
  onDismiss?: () => void
  /** What the box holds at first. */
  initialQuery?: string
  /** What the box holds after a pick. */
  textAfterPick?: (item: T) => string
}) {
  const listId = useId()
  const [query, setQuery] = useState(initialQuery)
  const [listOpen, setListOpen] = useState(false)
  const [active, setActive] = useState(0)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `search` is made anew each time
  const found = useMemo(() => search(query), [source, query])
  const count = found.items.length
  const expanded = listOpen && count > 0
  const optionId = (position: number) => `${listId}-option-${String(position)}`

  /** Closes the list and puts `text` in the box. */
  const reset = (text: string) => {
    setQuery(text)
    setListOpen(false)
    setActive(0)
  }
  const clear = () => {
    reset('')
  }

  const pick = (item: T) => {
    reset(textAfterPick(item))
    onPick(item)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        if (count === 0) return
        event.preventDefault()
        const step = event.key === 'ArrowDown' ? 1 : -1
        if (!expanded) {
          setListOpen(true)
          setActive(step === 1 ? 0 : count - 1)
        } else {
          setActive((now) => (now + step + count) % count)
        }
        return
      }
      case 'Enter': {
        const chosen = expanded ? found.items[active] : undefined
        if (chosen === undefined) return
        event.preventDefault()
        pick(chosen)
        return
      }
      case 'Escape':
        event.preventDefault()
        if (expanded) setListOpen(false)
        else if (query !== '') clear()
        else onDismiss?.()
        return
    }
  }

  return {
    query,
    status: statusText(query, count, found.total, words),
    expanded,
    clear,
    reset,
    closeList: () => {
      setListOpen(false)
    },
    inputProps: {
      type: 'text',
      role: 'combobox',
      value: query,
      autoComplete: 'off',
      spellCheck: false,
      'aria-autocomplete': 'list',
      'aria-expanded': expanded,
      'aria-controls': listId,
      ...(expanded && { 'aria-activedescendant': optionId(active) }),
      onChange: (event: { target: { value: string } }) => {
        setQuery(event.target.value)
        setListOpen(true)
        setActive(0)
      },
      onKeyDown,
    } as const,
    listProps: { listId, items: found.items, active, optionId, onPick: pick },
  }
}

/** The matches, as a listbox. */
export function ComboboxOptions<T>({
  listId,
  label,
  items,
  active,
  optionId,
  onPick,
  keyOf,
  children,
}: {
  listId: string
  label: string
  items: readonly T[]
  active: number
  optionId: (position: number) => string
  onPick: (item: T) => void
  keyOf: (item: T) => string
  /** What one option shows. */
  children: (item: T) => ReactNode
}) {
  const activeRef = useRef<HTMLLIElement>(null)
  useEffect(() => {
    const option = activeRef.current
    // Test browsers have no scrolling.
    if (option && 'scrollIntoView' in option) option.scrollIntoView({ block: 'nearest' })
  }, [active])

  return (
    <ul id={listId} role="listbox" aria-label={label} className="flex flex-col gap-1">
      {items.map((item, position) => {
        const selected = position === active
        return (
          <li
            key={keyOf(item)}
            id={optionId(position)}
            ref={selected ? activeRef : undefined}
            role="option"
            aria-selected={selected}
            // Keeps focus in the box, so the list doesn't close before the click lands.
            onMouseDown={(event) => {
              event.preventDefault()
            }}
            onClick={() => {
              onPick(item)
            }}
            className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-ink hover:bg-highlight aria-selected:bg-highlight aria-selected:outline-2 aria-selected:outline-focus"
          >
            {children(item)}
          </li>
        )
      })}
    </ul>
  )
}

/** A line under an option's name, such as a life span. */
export function OptionDetail({ children }: { children: ReactNode }) {
  return (
    <span className="block text-sm text-quiet">
      <span className="sr-only">, </span>
      {children}
    </span>
  )
}

/**
 * A combobox as a form field: a labelled box with its status and matches below. Leaving without
 * choosing puts back what was chosen.
 */
export function ComboboxField({
  id,
  label,
  placeholder,
  chosen = '',
  combobox,
  children,
}: {
  id?: string
  label: string
  placeholder: string
  /** The name of what's already chosen, if that shows in the box. */
  chosen?: string
  combobox: Pick<
    ReturnType<typeof useCombobox>,
    'query' | 'status' | 'expanded' | 'reset' | 'inputProps'
  >
  /** The matches, given the list's name. */
  children: (label: string) => ReactNode
}) {
  const ownId = useId()
  const inputId = id ?? ownId
  const [focused, setFocused] = useState(false)

  return (
    <div
      className="relative flex min-w-0 flex-1 flex-col gap-1"
      onFocus={() => {
        setFocused(true)
      }}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return
        setFocused(false)
        combobox.reset(chosen)
      }}
    >
      <label htmlFor={inputId} className={LABEL}>
        {label}
      </label>
      <input
        id={inputId}
        {...combobox.inputProps}
        onFocus={(event) => {
          event.currentTarget.select()
        }}
        placeholder={placeholder}
        className={FIELD}
      />
      {focused && (
        <p role="status" className="text-sm text-quiet">
          {combobox.query !== chosen ? combobox.status : ''}
        </p>
      )}
      {combobox.expanded && (
        <div className="absolute top-full right-0 left-0 z-10 mt-1 max-h-80 overflow-y-auto rounded-2xl border border-line bg-surface p-2 shadow-lg">
          {children(`${label}: matches`)}
        </div>
      )}
    </div>
  )
}
