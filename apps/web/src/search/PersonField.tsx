import type { TreeGraph } from '@dendrogeny/domain'
import { ComboboxField } from './combobox.tsx'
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
  const { people } = peopleIndex(graph)
  const chosen = personId === undefined ? '' : people.get(personId)?.name || 'No name recorded'
  const combobox = usePersonCombobox({ graph, onPick, initialQuery: chosen, afterPick })

  return (
    <ComboboxField
      label={label}
      placeholder="Type part of a name"
      chosen={chosen}
      combobox={combobox}
    >
      {(listLabel) => <PersonOptions label={listLabel} {...combobox.listProps} />}
    </ComboboxField>
  )
}
