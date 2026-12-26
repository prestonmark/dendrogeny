import type { ReactNode } from 'react'

/** A message read out when it changes, for progress. */
export function Status({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="text-stone-600">
      {children}
    </p>
  )
}

/** A message read out at once, for something that went wrong. */
export function Alert({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="text-red-800">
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
}: {
  children: ReactNode
  onClick?: () => void
  type?: 'button' | 'submit'
  disabled?: boolean
  variant?: 'primary' | 'secondary' | 'danger'
}) {
  const look = {
    primary: 'bg-stone-900 text-white hover:bg-stone-700',
    secondary: 'border border-stone-300 text-stone-900 hover:bg-stone-100',
    danger: 'bg-red-800 text-white hover:bg-red-700',
  }[variant]
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`w-full rounded-lg px-4 py-3 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto sm:self-start ${look}`}
    >
      {children}
    </button>
  )
}

/** Waits, for polling a job. */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Shown wherever a call finds the session has ended. */
export const SESSION_ENDED = 'Your session has ended. Please sign in again.'
