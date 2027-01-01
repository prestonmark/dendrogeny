import type { TreeGraph } from '@dendrogeny/domain'
import { useId, useState } from 'react'
import { FIELD, LABEL } from '../ui.tsx'
import { peopleIndex } from './people-index.ts'
import { PersonOptions, usePersonCombobox } from './person-combobox.tsx'

/**
 * A form field for choosing a person (#88): a labelled search box that shows the name of the
 * person chosen. Typing searches; leaving without choosing puts the chosen name back. Key it
 * by the person chosen, so a change from outside, such as a swap, shows their name.
 */
export function PersonField({
  graph,
  label,
  personId,
  onPick,
  afterPick = 'name',
}: {
  graph: TreeGraph
  label: string
  personId: string | undefined
  onPick: (personId: string) => void
  /** Shows the name chosen, or empties the box to choose another. */
  afterPick?: 'name' | 'clear'
}) {
  const inputId = useId()
  const { people } = peopleIndex(graph)
  const chosen = personId === undefined ? '' : people.get(personId)?.name || 'No name recorded'
  const [focused, setFocused] = useState(false)
  const combobox = usePersonCombobox({ graph, onPick, initialQuery: chosen, afterPick })
  const editing = combobox.query !== chosen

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
        placeholder="Type part of a name"
        className={FIELD}
      />
      {focused && (
        <p role="status" className="text-sm text-quiet">
          {editing ? combobox.status : ''}
        </p>
      )}
      {combobox.expanded && (
        <div className="absolute top-full right-0 left-0 z-10 mt-1 max-h-80 overflow-y-auto rounded-2xl border border-line bg-surface p-2 shadow-lg">
          <PersonOptions label={`${label}: matches`} {...combobox.listProps} />
        </div>
      )}
    </div>
  )
}
