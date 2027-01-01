import type { Api } from '../api.ts'
import { useFileLinks, type FileLinks } from '../photos/file-links.ts'
import { useServices } from '../shell/services.tsx'

/*
 * The main photos in the tree's boxes (#241). Browsers aren't allowed to keep the files
 * (ADR 0015), so each is fetched once and kept here, in memory, as a data URL. The screen, the
 * print and the saved image all use the same one, and a saved image then works on its own.
 */

/** How many are fetched at the same time. */
const AT_ONCE = 6

export interface TreePhotos {
  /** One as a data URL: undefined if it hasn't loaded yet, null if it couldn't be. */
  get: (fileId: string) => string | null | undefined
  /**
   * Loads those not loaded yet, trying again any that failed. Ends once each has loaded or
   * failed, or once `signal` stops it: those not started are then left, unless another wants them.
   */
  load: (fileIds: readonly string[], signal?: AbortSignal) => Promise<void>
  /** Calls back after each loads or fails, until the function it gives is called. */
  subscribe: (listener: () => void) => () => void
}

interface Wanted {
  fileId: string
  link: Promise<string | undefined>
  /** Everyone waiting for it. It's dropped only once they've all stopped. */
  signals: (AbortSignal | undefined)[]
  done: Promise<void>
  finish: () => void
}

export function createTreePhotos(
  links: FileLinks,
  download: (url: string) => Promise<Blob>,
): TreePhotos {
  const photos = new Map<string, string | null>()
  const wanted = new Map<string, Wanted>()
  const listeners = new Set<() => void>()
  let waiting: Wanted[] = []
  let running = 0

  const askForLink = (fileId: string) => {
    const link = links.get(fileId, 'small')
    // It's waited for later, when its turn comes.
    link.catch(() => undefined)
    return link
  }

  /** The photo, or null if the tree has no such file. */
  async function fetchPhoto(link: Promise<string | undefined>): Promise<string | null> {
    const url = await link
    return url === undefined ? null : dataUrl(await download(url))
  }

  async function start(one: Wanted) {
    let photo: string | null
    try {
      photo = await fetchPhoto(one.link)
    } catch {
      // The link may have stopped working while it waited. Once more is enough.
      links.forget(one.fileId, 'small')
      photo = await fetchPhoto(askForLink(one.fileId)).catch(() => null)
    }
    photos.set(one.fileId, photo)
    running -= 1
    wanted.delete(one.fileId)
    for (const listener of listeners) listener()
    one.finish()
    startMore()
  }

  function startMore() {
    while (running < AT_ONCE) {
      const [next, ...others] = waiting
      if (!next) return
      waiting = others
      if (next.signals.every((signal) => signal?.aborted)) {
        wanted.delete(next.fileId)
        next.finish()
      } else {
        running += 1
        void start(next)
      }
    }
  }

  return {
    get: (fileId) => photos.get(fileId),
    async load(fileIds, signal) {
      const all = [...new Set(fileIds)].filter((fileId) => typeof photos.get(fileId) !== 'string')
      const each = all.map((fileId) => {
        const known = wanted.get(fileId)
        if (known) {
          known.signals.push(signal)
          return known.done
        }
        let finish: () => void = () => undefined
        const done = new Promise<void>((resolve) => {
          finish = resolve
        })
        // Links are asked for all together, as one request can give many.
        const one = { fileId, link: askForLink(fileId), signals: [signal], done, finish }
        wanted.set(fileId, one)
        waiting.push(one)
        return done
      })
      startMore()
      await Promise.all(each)
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

function dataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      resolve(reader.result as string)
    }
    reader.onerror = () => {
      reject(new Error('The photo could not be read'))
    }
    // Every small version is a JPEG, whatever type it was sent as.
    reader.readAsDataURL(new Blob([file], { type: 'image/jpeg' }))
  })
}

/** The photos of the tree last looked at, so that coming back to it fetches none again. */
const latest = new WeakMap<Api, { links: FileLinks; photos: TreePhotos }>()

/** The tree's photos. In memory only, like all the app loads. */
export function useTreePhotos(): TreePhotos {
  const { api } = useServices()
  // These change with the tree and with who is signed in.
  const links = useFileLinks()
  const known = latest.get(api)
  if (known?.links === links) return known.photos
  const photos = createTreePhotos(links, (url) => api.downloadFile(url))
  latest.set(api, { links, photos })
  return photos
}

// --- Whether they're shown ---

/** Kept only when they're turned off. It says nothing about anyone. */
const KEY = 'dendrogeny:tree-photos'
const OFF = 'off'

/** Whether the tree shows photos in this browser: yes, until turned off in Options. */
export function loadPhotosShown(): boolean {
  try {
    return localStorage.getItem(KEY) !== OFF
  } catch {
    // Storage can be turned off, and the tree works without it.
    return true
  }
}

export function savePhotosShown(shown: boolean): void {
  try {
    if (shown) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, OFF)
  } catch {
    // It then lasts until the page is closed.
  }
}
