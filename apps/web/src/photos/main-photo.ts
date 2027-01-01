import type { MainPhoto } from '@dendrogeny/domain'
import type { Api } from '../api.ts'
import { ApiError } from '../api.ts'
import { isConflict } from '../people/failures.ts'
import { FileMissing } from './add-form.ts'

const MAX_TRIES = 3

/**
 * Gives a person a main photo, or takes theirs away (#240). If someone else changes them
 * meanwhile, it tries again with their latest version.
 */
export async function saveMainPhoto(
  api: Pick<Api, 'fetchPerson' | 'saveChanges'>,
  accessToken: string,
  treeId: string,
  personId: string,
  mainPhoto: MainPhoto | undefined,
): Promise<void> {
  for (let tries = 1; ; tries += 1) {
    const {
      version,
      mainPhoto: had,
      ...rest
    } = await api.fetchPerson(accessToken, treeId, personId)
    // As it is already, such as when an earlier try's answer was lost.
    if (had?.fileId === mainPhoto?.fileId) return
    const record = mainPhoto ? { ...rest, mainPhoto } : rest
    try {
      await api.saveChanges(accessToken, treeId, [
        { action: 'update', type: 'person', version, record },
      ])
      return
    } catch (error) {
      if (!isConflict(error)) throw error
      const { conflicts } = error as ApiError
      if (conflicts.some(({ reason }) => reason === 'file_missing')) throw new FileMissing()
      if (tries === MAX_TRIES) throw error
    }
  }
}
