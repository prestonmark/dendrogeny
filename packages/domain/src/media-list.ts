import { z } from 'zod'
import { genealogicalDateSchema } from './dates.ts'
import {
  MEDIA_FORMATS,
  recordIdSchema,
  type Family,
  type Media,
  type Person,
  type Source,
} from './records.ts'

/**
 * `GET /api/trees/:treeId/media`: every photo and document in the tree in compact form, each
 * with what it's linked to (ADR 0015). The web app sorts, narrows and searches it. Notes are
 * only in the full record.
 */

const linksSchema = z.array(recordIdSchema).optional()

export const mediaSummarySchema = z.object({
  id: recordIdSchema,
  fileId: recordIdSchema,
  format: z.enum(MEDIA_FORMATS),
  size: z.number().int(),
  width: z.number().int().optional(),
  height: z.number().int().optional(),
  title: z.string().optional(),
  date: genealogicalDateSchema.optional(),
  /** The place's name. */
  place: z.string().optional(),
  /** When it was added, to show the newest first. */
  addedAt: z.iso.datetime().optional(),
  /** The records linked to it, absent when there are none of a kind. */
  people: linksSchema,
  families: linksSchema,
  sources: linksSchema,
  /** The people whose main photo was cropped from it. */
  mainPhotoOf: linksSchema,
})

export const mediaListSchema = z.object({
  /** Also sent as the response's ETag. */
  treeVersion: z.number().int().min(0),
  media: z.array(mediaSummarySchema),
})

export type MediaSummary = z.infer<typeof mediaSummarySchema>
export type MediaList = z.infer<typeof mediaListSchema>

/** The records that can be linked to media. */
export interface MediaHolders {
  people: readonly Person[]
  families: readonly Family[]
  sources: readonly Source[]
}

/** The IDs of the records linked to each photo or document, by its ID. */
function linksByMedia(
  records: readonly { id: string; media?: string[] | undefined }[],
): Map<string, string[]> {
  const links = new Map<string, string[]>()
  for (const { id, media = [] } of records) {
    for (const mediaId of media) {
      const found = links.get(mediaId)
      if (found) found.push(id)
      else links.set(mediaId, [id])
    }
  }
  return links
}

/** The IDs of the people whose main photo came from each photo, by its ID. */
function mainPhotosByMedia(people: readonly Person[]): Map<string, string[]> {
  return linksByMedia(
    people.flatMap(({ id, mainPhoto }) => (mainPhoto ? [{ id, media: [mainPhoto.mediaId] }] : [])),
  )
}

/** The compact list of a tree's media, at a tree version, with when each was added, by its ID. */
export function toMediaList(
  treeVersion: number,
  media: readonly Media[],
  holders: MediaHolders,
  addedAt: ReadonlyMap<string, string> = new Map(),
): MediaList {
  const people = linksByMedia(holders.people)
  const families = linksByMedia(holders.families)
  const sources = linksByMedia(holders.sources)
  const mainPhotos = mainPhotosByMedia(holders.people)
  return {
    treeVersion,
    media: media.map((item) => {
      const [byPeople, byFamilies, bySources, mainPhotoOf] = [
        people,
        families,
        sources,
        mainPhotos,
      ].map((links) => links.get(item.id))
      const added = addedAt.get(item.id)
      return {
        id: item.id,
        fileId: item.fileId,
        format: item.format,
        size: item.size,
        ...(item.width !== undefined && { width: item.width }),
        ...(item.height !== undefined && { height: item.height }),
        ...(item.title !== undefined && { title: item.title }),
        ...(item.date && { date: item.date }),
        ...(item.place && { place: item.place.name }),
        ...(added !== undefined && { addedAt: added }),
        ...(byPeople && { people: byPeople }),
        ...(byFamilies && { families: byFamilies }),
        ...(bySources && { sources: bySources }),
        ...(mainPhotoOf && { mainPhotoOf }),
      }
    }),
  }
}
