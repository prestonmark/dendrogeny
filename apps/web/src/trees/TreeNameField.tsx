import { createTreeRequestSchema } from '@dendrogeny/domain'
import { useEffect, useId, useRef, useState } from 'react'
import { FIELD, LABEL } from '../ui.tsx'
import { treeNameMessage } from './tree-name.ts'

/** A new tree's name as it's typed, and what's wrong with it once it's been refused. */
export function useTreeName(initial = '') {
  const [name, setName] = useState(initial)
  const [error, setError] = useState<string>()
  const field = useRef<HTMLInputElement>(null)
  /** Focus goes to the field when the name it holds is refused. */
  const focusField = useRef(false)

  useEffect(() => {
    if (!focusField.current) return
    focusField.current = false
    field.current?.focus()
  })

  return {
    name,
    error,
    field,
    change: (value: string) => {
      setName(value)
      setError(undefined)
    },
    /** The name to send, trimmed; or undefined, having said what's wrong beside the field. */
    check: (): string | undefined => {
      const parsed = createTreeRequestSchema.safeParse({ name })
      if (!parsed.success) {
        setError(treeNameMessage(name))
        focusField.current = true
        return undefined
      }
      setError(undefined)
      return parsed.data.name
    },
  }
}

/** The field for naming a new tree, on the pages for creating one and for cloning one. */
export function TreeNameField({
  label,
  treeName: { name, error, field, change },
}: {
  label: string
  treeName: ReturnType<typeof useTreeName>
}) {
  const fieldId = useId()
  const errorId = `${fieldId}-error`
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={fieldId} className={LABEL}>
        {label}
      </label>
      {error !== undefined && (
        <p id={errorId} className="text-sm font-semibold text-danger">
          {error}
        </p>
      )}
      <input
        ref={field}
        id={fieldId}
        type="text"
        autoComplete="off"
        value={name}
        aria-invalid={error !== undefined || undefined}
        aria-describedby={error !== undefined ? errorId : undefined}
        onChange={(event) => {
          change(event.target.value)
        }}
        className={`${FIELD} sm:max-w-md ${error !== undefined ? 'border-danger' : ''}`}
      />
    </div>
  )
}
