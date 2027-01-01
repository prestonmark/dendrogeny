import type { FileVersion } from '@dendrogeny/domain'
import { useEffect, useRef, useState } from 'react'
import { useFileLinks } from './file-links.ts'

/**
 * Loads a photo for an `<img>`, with a link asked for when it's needed: as it comes near the
 * screen, unless it's wanted at once. Key what uses it by the file: another starts afresh.
 */
export function usePicture(
  fileId: string,
  version: Exclude<FileVersion, 'original'>,
  atOnce: boolean,
  /** Told when it can't be shown, as when its file has gone. */
  onFailed?: () => void,
) {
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

  const fail = () => {
    setFailed(true)
    onFailed?.()
  }
  const load = () => {
    links.get(fileId, version).then(
      (url) => {
        if (!alive.current) return
        if (url === undefined) fail()
        else setSrc(url)
      },
      () => {
        if (alive.current) fail()
      },
    )
  }
  // Once it has a picture, a new link, as after signing in again, isn't a reason to load another.
  const wanted = near && src === undefined && !failed
  useEffect(() => {
    if (wanted) load()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when it's first wanted
  }, [wanted])

  const onError = () => {
    links.forget(fileId, version)
    if (retried.current) {
      fail()
      return
    }
    // The link may have stopped working, as after the computer slept. Once is enough.
    retried.current = true
    load()
  }

  return { image, src, failed, onError }
}
