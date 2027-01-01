import type { FileVersion } from '@dendrogeny/domain'
import type { CSSProperties } from 'react'
import { usePicture } from './use-picture.ts'

/**
 * A photo in a frame, with a link asked for when it's needed. In a list it loads as it comes near
 * the screen, so a long one costs little. Key it by its file: another photo starts afresh.
 */
export function Picture({
  fileId,
  version,
  description,
  atOnce = false,
  className,
  style,
}: {
  fileId: string
  version: Exclude<FileVersion, 'original'>
  /** Empty when its words are beside it. */
  description: string
  /** Loads it without waiting for it to be near the screen. */
  atOnce?: boolean
  /** The frame's shape. */
  className: string
  style?: CSSProperties
}) {
  const { image, src, failed, onError } = usePicture(fileId, version, atOnce)

  const frame = `flex w-full items-center justify-center overflow-hidden rounded-xl bg-highlight ${className}`
  if (failed) {
    return (
      <span className={`${frame} p-3 text-center text-sm text-ink`} style={style}>
        {description !== '' && <span className="sr-only">{description}. </span>}
        <span>This photo couldn&apos;t be shown.</span>
      </span>
    )
  }
  return (
    <span className={frame} style={style}>
      <img
        ref={image}
        src={src}
        alt={description}
        decoding="async"
        onError={onError}
        className="size-full object-contain text-transparent"
      />
    </span>
  )
}
