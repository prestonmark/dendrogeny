import {
  withoutLostPhotos,
  type ChangesRequest,
  type ChangesResponse,
  type LeftOut,
} from '@dendrogeny/domain'
import { ApiError, type Api } from '../api.ts'

/** Once as it is, then without photos deleted since, then without main photos whose files went. */
const MAX_TRIES = 3

/**
 * Saves an undo or restore. If all that stops it is photos that no longer exist, it comes back
 * without them, and says how many (#240, #243).
 */
export async function putBack(
  api: Pick<Api, 'saveChanges'>,
  accessToken: string,
  treeId: string,
  request: ChangesRequest,
): Promise<{ saved: ChangesResponse; leftOut: LeftOut }> {
  let next = request
  const leftOut: LeftOut = { media: 0, mainPhotos: 0 }
  for (let tries = 1; ; tries += 1) {
    try {
      const saved = await api.saveChanges(accessToken, treeId, next.changes, next.about)
      return { saved, leftOut }
    } catch (error) {
      const without =
        error instanceof ApiError && tries < MAX_TRIES
          ? withoutLostPhotos(next, error.conflicts)
          : undefined
      if (!without) throw error
      next = without.request
      leftOut.media += without.leftOut.media
      leftOut.mainPhotos += without.leftOut.mainPhotos
    }
  }
}

/** Says what something came back without, a sentence each, or nothing if it has everything. */
export function leftOutWords({ media, mainPhotos }: LeftOut): string[] {
  const words: string[] = []
  if (media === 1) words.push('1 photo or document no longer in the tree was left out.')
  if (media > 1) {
    words.push(`${String(media)} photos or documents no longer in the tree were left out.`)
  }
  if (mainPhotos === 1) {
    words.push('The main photo was left out, because its file has gone.')
  }
  if (mainPhotos > 1) {
    words.push(`${String(mainPhotos)} main photos were left out, because their files have gone.`)
  }
  return words
}
