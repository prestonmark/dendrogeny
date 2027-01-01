import {
  MAX_MEDIA_PER_RECORD,
  type Change,
  type Family,
  type Person,
  type Source,
} from '@dendrogeny/domain'
import type { Api } from '../api.ts'

/* What a photo or document can be linked to (#242): each of these has a list of its own. */

export interface Holder {
  type: 'person' | 'family' | 'source'
  id: string
}

type HolderRecord =
  | { type: 'person'; record: Person }
  | { type: 'family'; record: Family }
  | { type: 'source'; record: Source }

export type HolderApi = Pick<Api, 'fetchPerson' | 'fetchFamily' | 'fetchSource'>

/** The latest version of something to link or unlink. */
export async function fetchHolder(
  api: HolderApi,
  accessToken: string,
  treeId: string,
  { type, id }: Holder,
): Promise<HolderRecord> {
  switch (type) {
    case 'person':
      return { type, record: await api.fetchPerson(accessToken, treeId, id) }
    case 'family':
      return { type, record: await api.fetchFamily(accessToken, treeId, id) }
    case 'source':
      return { type, record: await api.fetchSource(accessToken, treeId, id) }
  }
}

/** The change that gives a record this list of photos and documents, and leaves the rest. */
function withMedia(holder: HolderRecord, media: string[]): Change {
  // Each kind on its own, so that its record keeps its type.
  switch (holder.type) {
    case 'person': {
      const { version, ...record } = holder.record
      return { action: 'update', type: 'person', version, record: { ...record, media } }
    }
    case 'family': {
      const { version, ...record } = holder.record
      return { action: 'update', type: 'family', version, record: { ...record, media } }
    }
    case 'source': {
      const { version, ...record } = holder.record
      return { action: 'update', type: 'source', version, record: { ...record, media } }
    }
  }
}

export const isLinked = ({ record }: HolderRecord, mediaId: string) =>
  record.media?.includes(mediaId) ?? false

/** Something linked already has as many photos and documents as it can. */
export class TooManyPhotos extends Error {
  readonly holder: Holder
  constructor(holder: Holder) {
    super('Too many photos and documents')
    this.holder = holder
  }
}

/** Links it, last among what the record has. */
export function linkChange(holder: HolderRecord, mediaId: string): Change {
  const media = holder.record.media ?? []
  if (media.length >= MAX_MEDIA_PER_RECORD) {
    throw new TooManyPhotos({ type: holder.type, id: holder.record.id })
  }
  return withMedia(holder, [...media, mediaId])
}

export function unlinkChange(holder: HolderRecord, mediaId: string): Change {
  return withMedia(
    holder,
    (holder.record.media ?? []).filter((id) => id !== mediaId),
  )
}

/** What a form links, in the order it's saved in. */
export function holdersOf(
  people: readonly string[],
  { families, sources }: { families: readonly string[]; sources: readonly string[] },
): Holder[] {
  return [
    ...people.map((id) => ({ type: 'person', id }) as const),
    ...families.map((id) => ({ type: 'family', id }) as const),
    ...sources.map((id) => ({ type: 'source', id }) as const),
  ]
}
