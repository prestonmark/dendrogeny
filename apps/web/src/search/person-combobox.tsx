import type { SearchResult, TreeGraph, TreeGraphPerson } from '@dendrogeny/domain'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { lifeYears } from '../people/life-years.ts'
import { MainPhoto } from '../photos/MainPhoto.tsx'
import { peopleIndex } from './people-index.ts'

/**
 * Choosing a person by typing part of their name (#87): the ARIA combobox pattern, as a list
 * with the first match selected automatically. The header search uses it, and so can any
 * form that needs a person (#88).
 */

/** "A", "A and B", "A, B and C". */
function listOf(names: string[]): string {
  if (names.length <= 1) return names.join('')
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`
}

function hintText(
  hint: SearchResult['hint'],
  people: ReadonlyMap<string, TreeGraphPerson>,
): string | undefined {
  if (!hint) return undefined
  const names = hint.personIds.map((id) => people.get(id)?.name ?? '').filter((name) => name !== '')
  if (names.length === 0) return undefined
  return `${hint.relation === 'child' ? 'Child' : 'Partner'} of ${listOf(names)}`
}

/** What the status line says about the matches. */
function statusText(query: string, shown: number, total: number): string {
  if (query.trim() === '') return ''
  if (total === 0) return 'No one found'
  if (total > shown) {
    return `Showing ${String(shown)} of ${String(total)} people. Add more of the name, or a year, to narrow it down.`
  }
  return total === 1 ? '1 person found' : `${String(total)} people found`
}

export function usePersonCombobox({
  graph,
  onPick,
  onDismiss,
  initialQuery = '',
  afterPick = 'clear',
}: {
  graph: TreeGraph
  /** Called with the person chosen, after the box has emptied or shown their name. */
  onPick: (personId: string) => void
  /** Called when Escape finds nothing left to close or clear. */
  onDismiss?: () => void
  /** What the box holds at first, such as the name of the person already chosen. */
  initialQuery?: string
  /** After a pick, empty the box (a search) or show the name chosen (a form field). */
  afterPick?: 'clear' | 'name'
}) {
  const listId = useId()
  const [query, setQuery] = useState(initialQuery)
  const [listOpen, setListOpen] = useState(false)
  const [active, setActive] = useState(0)
  const { index, people } = peopleIndex(graph)
  const found = useMemo(() => index.search(query), [index, query])
  const count = found.people.length
  const expanded = listOpen && count > 0
  const optionId = (position: number) => `${listId}-option-${String(position)}`

  const clear = () => {
    setQuery('')
    setListOpen(false)
    setActive(0)
  }

  const pick = (personId: string) => {
    clear()
    if (afterPick === 'name') setQuery(people.get(personId)?.name ?? '')
    onPick(personId)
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
        const chosen = expanded ? found.people[active] : undefined
        if (!chosen) return
        event.preventDefault()
        pick(chosen.personId)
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
    results: found.people,
    status: statusText(query, count, found.total),
    expanded,
    clear,
    /** Closes the list and puts `text` in the box. */
    reset: (text: string) => {
      setQuery(text)
      setListOpen(false)
      setActive(0)
    },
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
    listProps: {
      listId,
      people,
      results: found.people,
      active,
      optionId,
      onPick: pick,
    },
  }
}

/** The matches, as a listbox of options with name, life years, a hint and any main photo. */
export function PersonOptions({
  listId,
  label,
  people,
  results,
  active,
  optionId,
  onPick,
}: ReturnType<typeof usePersonCombobox>['listProps'] & { label: string }) {
  const activeRef = useRef<HTMLLIElement>(null)
  useEffect(() => {
    const option = activeRef.current
    // Test browsers have no scrolling.
    if (option && 'scrollIntoView' in option) option.scrollIntoView({ block: 'nearest' })
  }, [active])

  return (
    <ul id={listId} role="listbox" aria-label={label} className="flex flex-col gap-1">
      {results.map((result, position) => {
        const person = people.get(result.personId)
        const years = person && lifeYears(person)
        const hint = hintText(result.hint, people)
        const selected = position === active
        return (
          <li
            key={result.personId}
            id={optionId(position)}
            ref={selected ? activeRef : undefined}
            role="option"
            aria-selected={selected}
            // Keeps focus in the box, so the list doesn't close before the click lands.
            onMouseDown={(event) => {
              event.preventDefault()
            }}
            onClick={() => {
              onPick(result.personId)
            }}
            className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-ink hover:bg-highlight aria-selected:bg-highlight aria-selected:outline-2 aria-selected:outline-focus"
          >
            <span className="min-w-0 flex-1">
              <strong className="block font-semibold">{person?.name || 'No name recorded'}</strong>
              {years !== undefined && (
                <span className="block text-sm text-quiet">
                  <span className="sr-only">, </span>
                  {years}
                </span>
              )}
              {hint !== undefined && (
                <span className="block text-sm text-quiet">
                  <span className="sr-only">, </span>
                  {hint}
                </span>
              )}
            </span>
            {/* On the right, so that names line up whether or not each has one. */}
            {person?.mainPhoto !== undefined && (
              <MainPhoto key={person.mainPhoto} fileId={person.mainPhoto} className="size-11" />
            )}
          </li>
        )
      })}
    </ul>
  )
}
