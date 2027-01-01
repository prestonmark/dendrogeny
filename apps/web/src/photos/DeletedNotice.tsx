import { SeeChange } from '../history/SeeChange.tsx'

/** After deleting a photo or document (#239), wherever that leads back to. */
export function DeletedNotice({ isPhoto, entryId }: { isPhoto: boolean; entryId?: string }) {
  return (
    <div role="status" className="flex flex-col gap-1 text-ink">
      <p>The {isPhoto ? 'photo' : 'document'} is deleted.</p>
      <p>
        <SeeChange entryId={entryId} />
      </p>
    </div>
  )
}
