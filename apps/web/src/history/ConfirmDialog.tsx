import { useEffect, useId, useRef, type ReactNode } from 'react'
import { Alert, Button } from '../ui.tsx'

/** Asks before changing the tree or its history from a history page, in a native modal dialog. */
export function ConfirmDialog({
  title,
  confirm,
  pending,
  isPending,
  disabled = false,
  variant = 'primary',
  failure,
  onConfirm,
  onClose,
  children,
}: {
  title: string
  confirm: string
  /** The confirming button's words while it's under way. */
  pending: string
  isPending: boolean
  disabled?: boolean
  variant?: 'primary' | 'danger'
  failure: ReactNode
  onConfirm: () => void
  onClose: () => void
  children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const headingId = useId()
  useEffect(() => {
    dialog.current?.showModal()
  }, [])
  return (
    <dialog
      ref={dialog}
      aria-labelledby={headingId}
      onClose={onClose}
      onCancel={(event) => {
        if (isPending) event.preventDefault()
      }}
      className="fixed inset-0 m-auto h-fit max-h-[calc(100%-2rem)] w-[min(34rem,calc(100%-2rem))] overflow-y-auto rounded-2xl border border-line bg-surface p-6 text-ink shadow-xl backdrop:bg-page/80"
    >
      <div className="flex flex-col gap-4">
        <h2 id={headingId} className="text-xl font-semibold">
          {title}
        </h2>
        {children}
        {failure !== undefined && <Alert>{failure}</Alert>}
        <div className="flex flex-col gap-3 sm:flex-row">
          <Button variant={variant} disabled={disabled || isPending} onClick={onConfirm}>
            {isPending ? pending : confirm}
          </Button>
          <Button
            variant="secondary"
            disabled={isPending}
            onClick={() => {
              dialog.current?.close()
            }}
          >
            Cancel
          </Button>
        </div>
      </div>
    </dialog>
  )
}
