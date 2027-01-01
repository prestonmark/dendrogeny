import type { ReactNode } from 'react'
import { useTree } from '../trees/tree-context.tsx'
import { usePicture } from './use-picture.ts'

/**
 * A person's main photo (#240), square. Key it by its file. If it can't be loaded, nothing shows,
 * as for someone without one.
 */
export function MainPhoto({
  fileId,
  description = '',
  className,
}: {
  fileId: string
  /** Empty beside their name, which says it already. */
  description?: string
  /** Its size. */
  className: string
}) {
  const { image, src, failed, onError } = usePicture(fileId, 'small', false)
  if (failed) return null
  return (
    <span
      data-main-photo
      className={`block shrink-0 overflow-hidden rounded-xl bg-highlight ${className}`}
    >
      <img
        ref={image}
        src={src}
        alt={description}
        decoding="async"
        onError={onError}
        // Browsers draw a border around one that has nothing to show yet.
        className={`size-full object-cover text-transparent ${src === undefined ? 'opacity-0' : ''}`}
      />
    </span>
  )
}

/** Someone's name in a list, with their main photo beside it if they have one. */
export function WithMainPhoto({ personId, children }: { personId: string; children: ReactNode }) {
  const { graph } = useTree()
  const fileId = graph.people.find(({ id }) => id === personId)?.mainPhoto
  if (fileId === undefined) return children
  return (
    <span className="flex items-center gap-3">
      <MainPhoto key={fileId} fileId={fileId} className="size-12" />
      <span className="flex min-w-0 flex-col">{children}</span>
    </span>
  )
}
