import type { HistoryCopy, HistoryMedia } from '@dendrogeny/domain'
import { useState } from 'react'
import { usePicture } from '../photos/use-picture.ts'

/** How many photos a change shows before it counts the rest. */
const SHOWN = 4

/** Those of an entry's photos and documents that one person, family or source gained or lost. */
export function mediaLinkedIn(
  copy: HistoryCopy,
  media: readonly HistoryMedia[] = [],
): HistoryMedia[] {
  if ('unavailable' in copy) return []
  const [before, after] = [copy.before, copy.after].map(
    (record) => new Set(record && 'media' in record ? record.media : []),
  )
  return media.filter(({ id }) => before?.has(id) !== after?.has(id))
}

/**
 * The small versions of the photos a change was about (#243). Words beside them say what they
 * are. One whose file has gone isn't shown, nor is a document, which has no small version.
 */
export function ChangePhotos({ media }: { media: readonly HistoryMedia[] | undefined }) {
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set())
  const photos = [
    ...new Set((media ?? []).flatMap(({ fileId, format }) => (format === 'pdf' ? [] : [fileId]))),
  ]
  const shown = photos.slice(0, SHOWN).filter((fileId) => !gone.has(fileId))
  if (shown.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-2 py-1">
      {shown.map((fileId) => (
        <SmallPhoto
          key={fileId}
          fileId={fileId}
          onGone={() => {
            setGone((before) => new Set(before).add(fileId))
          }}
        />
      ))}
      {photos.length > SHOWN && (
        <span className="text-sm text-quiet">and {photos.length - SHOWN} more</span>
      )}
    </div>
  )
}

function SmallPhoto({ fileId, onGone }: { fileId: string; onGone: () => void }) {
  const { image, src, onError } = usePicture(fileId, 'small', false, onGone)
  return (
    <span className="flex size-20 items-center justify-center overflow-hidden rounded-xl bg-highlight">
      <img
        ref={image}
        src={src}
        alt=""
        decoding="async"
        onError={onError}
        className="size-full object-contain"
      />
    </span>
  )
}
