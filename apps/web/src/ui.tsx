import type { ReactNode } from 'react'

/** A message read out when it changes, for progress. */
export function Status({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="text-quiet">
      {children}
    </p>
  )
}

/** A message read out at once, for something that went wrong. */
export function Alert({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="rounded-xl bg-error px-4 py-3 text-on-error">
      {children}
    </p>
  )
}

export function Button({
  children,
  onClick,
  type = 'button',
  disabled = false,
  variant = 'primary',
  'aria-label': label,
}: {
  children: ReactNode
  onClick?: () => void
  type?: 'button' | 'submit'
  disabled?: boolean
  variant?: 'primary' | 'secondary' | 'danger'
  /** Its full name, starting with its words, when several buttons share them. */
  'aria-label'?: string
}) {
  const look = {
    primary: 'bg-accent text-on-accent hover:bg-accent/90',
    secondary: 'border border-quiet bg-surface text-ink hover:bg-highlight',
    danger: 'bg-danger text-on-danger hover:bg-danger/90',
  }[variant]
  return (
    <button
      type={type}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className={`min-h-11 w-full rounded-full px-5 py-2.5 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto sm:self-start ${look}`}
    >
      {children}
    </button>
  )
}

/** A text link in the accent colour. */
export const LINK =
  'rounded-sm font-medium text-accent underline underline-offset-4 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus'

/** A small pill, for a page's secondary links and buttons, which wrap on a phone. */
export const PILL =
  'inline-flex min-h-11 items-center rounded-full border border-quiet bg-surface px-4 py-2 text-sm font-semibold text-ink hover:bg-highlight focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-50'

/** A text field: 44 pixels tall, with a border that meets 3:1. */
export const FIELD =
  'min-h-11 w-full rounded-xl border border-quiet bg-surface px-3 py-2 text-ink placeholder:text-quiet focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus'

/** A field's label. */
export const LABEL = 'font-semibold text-ink'

/** A card holding one section of a page. */
export const CARD = 'flex flex-col gap-3 rounded-2xl border border-line bg-surface p-5'

/** Waits, for polling a job. */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Shown wherever a call finds the session has ended. */
export const SESSION_ENDED = 'Your session has ended. Please sign in again.'
