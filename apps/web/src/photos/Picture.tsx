import type { FileVersion } from '@dendrogeny/domain'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useFileLinks } from './file-links.ts'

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
  description: string
  /** Loads it without waiting for it to be near the screen. */
  atOnce?: boolean
  /** The frame's shape. */
  className: string
  style?: CSSProperties
}) {
  const links = useFileLinks()
  const image = useRef<HTMLImageElement>(null)
  const alive = useRef(true)
  const retried = useRef(false)
  const [near, setNear] = useState(atOnce)
  const [src, setSrc] = useState<string>()
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  useEffect(() => {
    const element = image.current
    if (!element || near) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some(({ isIntersecting }) => isIntersecting)) setNear(true)
      },
      { rootMargin: '300px' },
    )
    observer.observe(element)
    return () => {
      observer.disconnect()
    }
  }, [near])

  const load = () => {
    links.get(fileId, version).then(
      (url) => {
        if (!alive.current) return
        if (url === undefined) setFailed(true)
        else setSrc(url)
      },
      () => {
        if (alive.current) setFailed(true)
      },
    )
  }
  // Once it has a picture, a new link, as after signing in again, isn't a reason to load another.
  const wanted = near && src === undefined && !failed
  useEffect(() => {
    if (wanted) load()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when it's first wanted
  }, [wanted])

  const frame = `flex w-full items-center justify-center overflow-hidden rounded-xl bg-highlight ${className}`
  if (failed) {
    return (
      <span className={`${frame} p-3 text-center text-sm text-ink`} style={style}>
        <span className="sr-only">{description}. </span>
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
        onError={() => {
          links.forget(fileId, version)
          if (retried.current) {
            setFailed(true)
            return
          }
          // The link may have stopped working, as after the computer slept. Once is enough.
          retried.current = true
          load()
        }}
        className="size-full object-contain text-transparent"
      />
    </span>
  )
}
