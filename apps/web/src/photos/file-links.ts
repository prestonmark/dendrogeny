import type { FileLinksRequest, FileLinksResponse, FileVersion } from '@dendrogeny/domain'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import type { Api } from '../api.ts'

/*
 * Links to view files (ADR 0015). Each works for 15 minutes, so they're asked for when needed:
 * those wanted at about the same time together, and each kept until just before it stops working.
 */

export type FetchFileLinks = (files: FileLinksRequest['files']) => Promise<FileLinksResponse>

/** The most the API gives at once. */
const MAX_AT_ONCE = 100
/** How long to wait for others wanted at the same time. */
const GATHER_MS = 20
/** How long before it stops working a link is no longer used. */
const SPARE_MS = 60_000

export interface FileLinks {
  /** A link that works now, or undefined if the tree has no such file. */
  get: (fileId: string, version: FileVersion) => Promise<string | undefined>
  /** Drops a link that turned out not to work, so that the next is a fresh one. */
  forget: (fileId: string, version: FileVersion) => void
}

interface Wanted {
  fileId: string
  version: FileVersion
  resolve: (url: string | undefined) => void
  reject: (error: unknown) => void
}

export function createFileLinks(fetchLinks: FetchFileLinks): FileLinks {
  /** Links asked for or given. Those still being asked for have no end yet. */
  const links = new Map<string, { url: Promise<string | undefined>; until?: number }>()
  let waiting: Wanted[] = []

  const keyOf = (fileId: string, version: FileVersion) => `${fileId}/${version}`

  async function ask(wanted: Wanted[]) {
    try {
      const answer = await fetchLinks(wanted.map(({ fileId, version }) => ({ fileId, version })))
      const urls = new Map(answer.links.map((link) => [keyOf(link.fileId, link.version), link.url]))
      const until = Date.parse(answer.expiresAt) - SPARE_MS
      for (const { fileId, version, resolve } of wanted) {
        const key = keyOf(fileId, version)
        const url = urls.get(key)
        const link = links.get(key)
        if (url === undefined) links.delete(key)
        else if (link) link.until = until
        resolve(url)
      }
    } catch (error) {
      for (const { fileId, version, reject } of wanted) {
        links.delete(keyOf(fileId, version))
        reject(error)
      }
    }
  }

  function askForAll() {
    const all = waiting
    waiting = []
    for (let start = 0; start < all.length; start += MAX_AT_ONCE) {
      void ask(all.slice(start, start + MAX_AT_ONCE))
    }
  }

  return {
    get(fileId, version) {
      const key = keyOf(fileId, version)
      const known = links.get(key)
      if (known && (known.until === undefined || known.until > Date.now())) return known.url
      const url = new Promise<string | undefined>((resolve, reject) => {
        if (waiting.length === 0) setTimeout(askForAll, GATHER_MS)
        waiting.push({ fileId, version, resolve, reject })
      })
      links.set(key, { url })
      return url
    },
    forget(fileId, version) {
      links.delete(keyOf(fileId, version))
    },
  }
}

/** The links of the tree last looked at, so that going from person to person asks for few. */
const latest = new WeakMap<Api, { key: string; links: FileLinks }>()

/** The tree's links, shared by its pages. In memory only, like all the app loads. */
export function useFileLinks(): FileLinks {
  const { api } = useServices()
  const { user } = useSession()
  const { treeId } = useTree().tree
  const key = `${treeId} ${user.accessToken}`
  const known = latest.get(api)
  if (known?.key === key) return known.links
  const links = createFileLinks((files) => api.fetchFileLinks(user.accessToken, treeId, files))
  latest.set(api, { key, links })
  return links
}
