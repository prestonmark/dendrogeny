import type { SearchResult, TreeGraph, TreeGraphPerson } from '@dendrogeny/domain'
import { lifeYears } from '../people/life-years.ts'
import { MainPhoto } from '../photos/MainPhoto.tsx'
import {
  ComboboxOptions,
  OptionDetail,
  useCombobox,
  type Found,
  type FoundWords,
} from './combobox.tsx'
import { peopleIndex } from './people-index.ts'

/**
 * Choosing a person by typing part of their name (#87). The header search uses it, and so can
 * any form that needs a person (#88).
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

const WORDS: FoundWords = {
  none: 'No one found',
  one: '1 person found',
  many: 'people',
  narrow: 'Add more of the name, or a year, to narrow it down.',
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
  const { index, people } = peopleIndex(graph)
  const combobox = useCombobox({
    search: (query): Found<SearchResult> => {
      const { people: items, total } = index.search(query)
      return { items, total }
    },
    source: index,
    words: WORDS,
    initialQuery,
    textAfterPick: ({ personId }) =>
      afterPick === 'name' ? (people.get(personId)?.name ?? '') : '',
    onPick: ({ personId }) => {
      onPick(personId)
    },
    ...(onDismiss && { onDismiss }),
  })
  return { ...combobox, listProps: { ...combobox.listProps, people } }
}

/** The matches, as a listbox of options with name, life years, a hint and any main photo. */
export function PersonOptions({
  people,
  ...list
}: ReturnType<typeof usePersonCombobox>['listProps'] & { label: string }) {
  return (
    <ComboboxOptions {...list} keyOf={({ personId }) => personId}>
      {(result) => {
        const person = people.get(result.personId)
        const years = person && lifeYears(person)
        const hint = hintText(result.hint, people)
        return (
          <>
            <span className="min-w-0 flex-1">
              <strong className="block font-semibold">{person?.name || 'No name recorded'}</strong>
              {years !== undefined && <OptionDetail>{years}</OptionDetail>}
              {hint !== undefined && <OptionDetail>{hint}</OptionDetail>}
            </span>
            {/* On the right, so that names line up whether or not each has one. */}
            {person?.mainPhoto !== undefined && (
              <MainPhoto key={person.mainPhoto} fileId={person.mainPhoto} className="size-11" />
            )}
          </>
        )
      }}
    </ComboboxOptions>
  )
}
