import type { TreeGraph } from '@dendrogeny/domain'
import { useNavigate } from '@tanstack/react-router'
import { useRef, useState } from 'react'
import { PersonOptions, usePersonCombobox } from './person-combobox.tsx'

/**
 * Search in the header (#87). On a phone, tapping or typing in the box makes the search fill
 * the screen, with the matches under the box; it's the same box, so typing carries on.
 */
export function HeaderSearch({ graph, treeId }: { graph: TreeGraph; treeId: string }) {
  const navigate = useNavigate()
  const input = useRef<HTMLInputElement>(null)
  /** In use: on a phone, filling the screen. */
  const [engaged, setEngaged] = useState(false)
  const [focused, setFocused] = useState(false)

  const combobox = usePersonCombobox({
    graph,
    onPick: (personId) => {
      setEngaged(false)
      void navigate({ to: '/trees/$treeId/people/$personId', params: { treeId, personId } })
    },
    onDismiss: () => {
      setEngaged(false)
    },
  })
  const typed = combobox.query.trim() !== ''

  return (
    <div
      role="search"
      onFocus={() => {
        setFocused(true)
      }}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return
        setFocused(false)
        setEngaged(false)
        combobox.closeList()
      }}
      className={
        engaged
          ? 'relative w-40 sm:w-64 max-sm:fixed max-sm:inset-0 max-sm:z-20 max-sm:flex max-sm:w-auto max-sm:flex-col max-sm:gap-3 max-sm:bg-page max-sm:p-4'
          : 'relative w-40 min-w-0 sm:w-64'
      }
    >
      <div className="flex items-center gap-2">
        <input
          ref={input}
          {...combobox.inputProps}
          onChange={(event) => {
            setEngaged(true)
            combobox.inputProps.onChange(event)
          }}
          onPointerDown={() => {
            setEngaged(true)
          }}
          aria-label="Search people"
          placeholder="Search people"
          className="min-h-11 w-full min-w-0 rounded-full border border-quiet bg-surface px-4 py-2 text-ink placeholder:text-quiet focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        />
        {engaged && (
          <button
            type="button"
            onClick={() => {
              combobox.clear()
              setEngaged(false)
              input.current?.focus()
            }}
            className="min-h-11 shrink-0 rounded-full border border-quiet bg-surface px-4 font-semibold text-ink hover:bg-highlight focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus sm:hidden"
          >
            Close search
          </button>
        )}
      </div>
      {engaged && !typed && (
        <p className="text-quiet sm:hidden">
          Type part of a name. Add a year, such as 1850, to narrow it down.
        </p>
      )}
      {focused && (
        <div
          className={
            typed
              ? 'flex flex-col gap-2 text-ink sm:absolute sm:top-full sm:right-0 sm:mt-2 sm:max-h-[70vh] sm:w-[min(28rem,calc(100vw-2rem))] sm:overflow-y-auto sm:rounded-2xl sm:border sm:border-line sm:bg-surface sm:p-2 sm:shadow-lg max-sm:min-h-0 max-sm:flex-1 max-sm:overflow-y-auto max-sm:p-1'
              : 'sr-only'
          }
        >
          <p role="status" className="px-3 py-1 text-sm text-quiet">
            {combobox.status}
          </p>
          {combobox.expanded && <PersonOptions label="People found" {...combobox.listProps} />}
        </div>
      )}
    </div>
  )
}
