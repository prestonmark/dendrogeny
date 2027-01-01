import {
  displayName,
  type HistoryCopy,
  type HistoryMedia,
  type MediaFormat,
  type Name,
  type TreeGraph,
} from '@dendrogeny/domain'
import { useQueries } from '@tanstack/react-query'
import { useMemo } from 'react'
import { NO_NAME } from '../people/relative-words.ts'
import { useMedia } from '../photos/media.ts'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import type { NameLookup } from './difference-words.ts'

/** A person's name as a copy has it, shown as the tree shows names, without a title. */
export function copiedPersonName(names: readonly Name[] | undefined): string {
  const first = names?.[0]
  return first ? displayName(first) || NO_NAME : NO_NAME
}

/**
 * Names of people and titles of sources for the history's pages (#197, #214): people from the
 * tree now, or from the copies when they've gone; sources from the copies, or read from the tree.
 * Photos and documents too (#243), from the copies, the tree's list, or what the entries say.
 */
export function useNameLookup(
  copies: readonly HistoryCopy[],
  graph: TreeGraph,
  entryMedia: readonly HistoryMedia[] = [],
): NameLookup {
  const { api } = useServices()
  const { user } = useSession()
  const { tree } = useTree()
  const copied = useMemo(() => {
    const people = new Map<string, string>()
    const sources = new Map<string, string>()
    const media = new Map<string, { format: MediaFormat; title?: string | undefined }>()
    let mentionsMedia = false
    for (const copy of copies) {
      if ('unavailable' in copy) continue
      const record = copy.after ?? copy.before
      if (copy.type === 'person' && record && 'names' in record) {
        people.set(copy.id, copiedPersonName(record.names))
      }
      if (copy.type === 'media' && record && 'fileId' in record) {
        media.set(copy.id, { format: record.format, title: record.title })
      }
      mentionsMedia ||=
        copy.type === 'media' ||
        [copy.before, copy.after].some((each) => each && 'media' in each && each.media?.length)
      if (copy.type === 'source' && record && 'title' in record && record.title !== undefined) {
        sources.set(copy.id, record.title)
      }
    }
    return { people, sources, media, mentionsMedia }
  }, [copies])
  const cited = useMemo(() => {
    const ids = new Set<string>()
    for (const copy of copies) {
      if ('unavailable' in copy) continue
      for (const record of [copy.before, copy.after]) {
        if (record) for (const sourceId of citedSources(record)) ids.add(sourceId)
      }
    }
    return [...ids].filter((sourceId) => !copied.sources.has(sourceId))
  }, [copies, copied])
  const sources = useQueries({
    queries: cited.map((sourceId) => ({
      queryKey: ['source', tree.treeId, sourceId, graph.treeVersion],
      queryFn: () => api.fetchSource(user.accessToken, tree.treeId, sourceId),
    })),
  })
  const titles = new Map(
    cited.flatMap((sourceId, index) => {
      const title = sources[index]?.data?.title
      return title === undefined ? [] : [[sourceId, title] as const]
    }),
  )
  const list = useMedia(copied.mentionsMedia).data?.media
  const inTree = new Map(list?.map((media) => [media.id, media]))
  const said = new Map(entryMedia.map((media) => [media.id, media]))
  const names = new Map(graph.people.map((person) => [person.id, person.name]))
  return {
    person: (personId) => names.get(personId) ?? copied.people.get(personId),
    source: (sourceId) => copied.sources.get(sourceId) ?? titles.get(sourceId),
    media: (mediaId) => {
      const now = inTree.get(mediaId)
      const copy = copied.media.get(mediaId)
      const format = (copy ?? now ?? said.get(mediaId))?.format
      if (format === undefined) return undefined
      const title = (copy ?? now)?.title
      return {
        kind: format === 'pdf' ? 'document' : 'photo',
        ...(title !== undefined && { title }),
        gone: list !== undefined && !now,
      }
    },
  }
}

/** Every source a record cites, on itself or on its names and events. */
function citedSources(record: object): string[] {
  const found: string[] = []
  const visit = (value: unknown) => {
    if (Array.isArray(value)) {
      value.forEach(visit)
    } else if (typeof value === 'object' && value !== null) {
      const fields = value as Record<string, unknown>
      if (Array.isArray(fields.citations)) {
        for (const citation of fields.citations as { sourceId?: unknown }[]) {
          if (typeof citation.sourceId === 'string') found.push(citation.sourceId)
        }
      }
      for (const key of ['names', 'events', 'attributes']) visit(fields[key])
    }
  }
  visit(record)
  return found
}
