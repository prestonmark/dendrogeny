import {
  useEffect,
  useId,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import { PILL } from '../ui.tsx'

/** The classes for each button or link in a MenuButton's list. */
export const MENU_ITEM =
  'block min-h-11 w-full rounded-xl px-4 py-3 text-left font-medium text-ink hover:bg-highlight focus-visible:outline-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-50'

/** The list's width (w-64), and the gap it keeps from the edge of the window. */
const LIST_WIDTH = 256
const EDGE = 16

/**
 * A button that shows and hides a short list of buttons and links (#176): the disclosure
 * pattern rather than an ARIA menu, so links behave as links. Choosing an item (through
 * `close`), Escape, a click outside and focus moving out all close it; Escape also gives focus
 * back to the button. The list lines up with the button's start, or with its end when it
 * would run off the window.
 */
export function MenuButton({
  label,
  listLabel,
  buttonClassName = PILL,
  buttonRef,
  chevron = true,
  children,
}: {
  label: ReactNode
  /** Names the list for screen readers. */
  listLabel: string
  buttonClassName?: string
  /** For moving focus back to the button from outside, such as after a dialog closes. */
  buttonRef?: RefObject<HTMLButtonElement | null>
  /** Whether the button shows an arrow after its label; a round icon button has none. */
  chevron?: boolean
  /** The list's items, each an `li`, given a function that closes the list. */
  children: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [align, setAlign] = useState<'start' | 'end'>('start')
  const container = useRef<HTMLDivElement>(null)
  const ownButton = useRef<HTMLButtonElement>(null)
  const button = buttonRef ?? ownButton
  const listId = useId()

  const close = () => {
    setOpen(false)
  }

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && container.current?.contains(event.target)) return
      setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [open])

  const toggle = () => {
    if (!open) {
      const left = button.current?.getBoundingClientRect().left ?? 0
      setAlign(left + LIST_WIDTH > window.innerWidth - EDGE ? 'end' : 'start')
    }
    setOpen(!open)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !open) return
    close()
    button.current?.focus()
  }

  // Only when focus goes somewhere else: a click that focuses nothing, as Safari's do, is
  // left to the pointer handler, so it can't close the list before an item is chosen.
  const onBlur = (event: FocusEvent) => {
    const next = event.relatedTarget
    if (open && next instanceof Node && !container.current?.contains(next)) close()
  }

  return (
    <div ref={container} className="relative" onKeyDown={onKeyDown} onBlur={onBlur}>
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={toggle}
        className={`gap-1.5 ${buttonClassName}`}
      >
        {label}
        {chevron && (
          <svg
            viewBox="0 0 16 16"
            width={14}
            height={14}
            aria-hidden="true"
            focusable="false"
            className={`shrink-0 ${open ? 'rotate-180' : ''}`}
          >
            <path
              d="M3.5 6l4.5 4.5L12.5 6"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}
      </button>
      {open && (
        <ul
          id={listId}
          aria-label={listLabel}
          data-align={align}
          className={`absolute z-20 mt-2 w-64 max-w-[calc(100vw-2rem)] rounded-2xl border border-line bg-surface p-1.5 text-ink shadow-lg ${align === 'end' ? 'right-0' : 'left-0'}`}
        >
          {children(close)}
        </ul>
      )}
    </div>
  )
}
