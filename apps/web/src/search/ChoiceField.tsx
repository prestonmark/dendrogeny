import { ComboboxField, ComboboxOptions, OptionDetail, useCombobox } from './combobox.tsx'
import type { Found, FoundWords } from './combobox.tsx'

/** Something to choose by name, with what tells it from others of the same name. */
export interface Choice {
  id: string
  label: string
  hint?: string
}

/** Choices that can be searched. Make them once for what they're of, not each time. */
export interface Choices {
  search: (text: string) => Found<Choice>
}

/** A form field for linking something by typing part of its name, such as a family (#242). */
export function ChoiceField({
  id,
  label,
  placeholder,
  choices,
  words,
  onPick,
}: {
  id?: string
  label: string
  placeholder: string
  choices: Choices
  words: FoundWords
  onPick: (id: string) => void
}) {
  const combobox = useCombobox({
    search: choices.search,
    source: choices,
    words,
    onPick: (choice) => {
      onPick(choice.id)
    },
  })
  return (
    <ComboboxField
      {...(id !== undefined && { id })}
      label={label}
      placeholder={placeholder}
      combobox={combobox}
    >
      {(listLabel) => (
        <ComboboxOptions label={listLabel} {...combobox.listProps} keyOf={(choice) => choice.id}>
          {(choice) => (
            <span className="min-w-0 flex-1 break-words">
              <strong className="block font-semibold">{choice.label}</strong>
              {choice.hint !== undefined && <OptionDetail>{choice.hint}</OptionDetail>}
            </span>
          )}
        </ComboboxOptions>
      )}
    </ComboboxField>
  )
}
