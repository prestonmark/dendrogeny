import { withoutLostMainPhotos, type ChangesRequest } from '@dendrogeny/domain'
import { ApiError, type Api } from '../api.ts'

/**
 * Saves an undo or restore. If all that stops it is main photos whose files have gone, which they
 * do after 30 days, people come back without them (#240).
 */
export async function putBack(
  api: Pick<Api, 'saveChanges'>,
  accessToken: string,
  treeId: string,
  request: ChangesRequest,
) {
  const save = ({ changes, about }: ChangesRequest) =>
    api.saveChanges(accessToken, treeId, changes, about)
  try {
    return await save(request)
  } catch (error) {
    const without =
      error instanceof ApiError ? withoutLostMainPhotos(request, error.conflicts) : undefined
    if (!without) throw error
    return save(without)
  }
}
