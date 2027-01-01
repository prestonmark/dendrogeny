import {
  hasAtLeastRole,
  type CheckedFileDetails,
  type MediaSummary,
  type TreeGraphPerson,
} from '@dendrogeny/domain'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router'
import { useRef, useState, type ReactNode } from 'react'
import { ApiError } from '../api.ts'
import { Loading } from '../brand/Loading.tsx'
import { ConfirmDialog } from '../history/ConfirmDialog.tsx'
import { LoadError, PageHeading, usePageTitle } from '../shell/page.tsx'
import { graphKey } from '../shell/queries.ts'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { Alert, Button, CARD, LINK, PILL } from '../ui.tsx'
import { FileMissing } from './add-form.ts'
import { cropSource, firstCrop, type Crop, type PhotoSize } from './crop.ts'
import { Cropper } from './Cropper.tsx'
import { addFailure } from './failures.ts'
import { useFileLinks } from './file-links.ts'
import { saveMainPhoto } from './main-photo.ts'
import { MainPhoto } from './MainPhoto.tsx'
import { photoDescription, useMedia } from './media.ts'
import { Picture } from './Picture.tsx'
import { prepareCrop } from './prepare.ts'
import { uploadFile } from './upload.ts'

const route = getRouteApi('/_app/trees/$treeId/people/$personId/main-photo')

const HEADING = 'Main photo'

/** Choosing, cropping, changing and removing a person's main photo (#240). */
export function MainPhotoPage() {
  const { personId } = route.useParams()
  const { tree, graph } = useTree()
  const person = graph.people.find((candidate) => candidate.id === personId)
  // Never their name: browser history is kept on disk.
  usePageTitle(person ? HEADING : 'Person not found')
  const { treeId } = tree

  if (!person) {
    return (
      <>
        <PageHeading>Person not found</PageHeading>
        <p className="text-quiet">No one in this tree has this address.</p>
        <Link to="/trees/$treeId" params={{ treeId }} className={`self-start ${LINK}`}>
          Back to the tree
        </Link>
      </>
    )
  }

  return (
    <>
      <div className="flex flex-col gap-1">
        <PageHeading>{HEADING}</PageHeading>
        <p className="text-lg text-quiet">{person.name || 'No name recorded'}</p>
      </div>
      {hasAtLeastRole(tree.role, 'editor') ? (
        <Choose key={personId} person={person} />
      ) : (
        <>
          <p className="text-quiet">
            Only editors and owners can choose a main photo in this tree.
          </p>
          <BackToPerson personId={personId}>Back to their page</BackToPerson>
        </>
      )}
    </>
  )
}

function BackToPerson({
  personId,
  className = 'self-start',
  children,
}: {
  personId: string
  className?: string
  children: ReactNode
}) {
  const { treeId } = useTree().tree
  return (
    <Link
      to="/trees/$treeId/people/$personId"
      params={{ treeId, personId }}
      className={`${className} ${LINK}`}
    >
      {children}
    </Link>
  )
}

const MESSAGES = {
  forbidden: 'You can no longer change main photos in this tree.',
  otherwise: "We couldn't save this. Check your connection, then try again.",
}

/** Why saving or removing one failed. */
function failureOf(error: unknown): string {
  if (error instanceof CannotCrop) {
    return "This browser couldn't cut out that part. Try another photo, or another browser."
  }
  if (error instanceof ApiError && error.status === 404) {
    return 'This person is no longer in the tree.'
  }
  return addFailure(error, () => undefined, MESSAGES)
}

/** The browser couldn't open the photo, or draw a part of it. */
class CannotCrop extends Error {}

/** Shows a change once it's saved, back on the person's page. */
function useDone(personId: string) {
  const { treeId } = useTree().tree
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  return async (change: 'saved' | 'removed') => {
    await queryClient.refetchQueries({ queryKey: graphKey(treeId) })
    await navigate({
      to: '/trees/$treeId/people/$personId',
      params: { treeId, personId },
      state: { mainPhoto: { personId, change } },
    })
  }
}

function Choose({ person }: { person: TreeGraphPerson }) {
  const { photo: chosenId } = route.useSearch()
  const { api } = useServices()
  const { user } = useSession()
  const { tree, graph } = useTree()
  const { treeId } = tree
  const personId = person.id

  // The same query as their page's, so it's usually loaded already.
  const record = useQuery({
    queryKey: ['person', treeId, personId, graph.treeVersion],
    queryFn: () => api.fetchPerson(user.accessToken, treeId, personId),
  })
  const mediaIds = record.data?.media ?? []
  const list = useMedia(mediaIds.length > 0)

  const failed = [record, list].find(({ isError }) => isError)
  if (failed) {
    return (
      <LoadError
        error={failed.error}
        what="their photos"
        onRetry={() => {
          void failed.refetch()
        }}
      />
    )
  }
  if (!record.data || (mediaIds.length > 0 && !list.data)) return <Loading>Loading photos…</Loading>

  const byId = new Map((list.data?.media ?? []).map((media) => [media.id, media]))
  const photos = mediaIds
    .flatMap((id) => byId.get(id) ?? [])
    .filter(({ format }) => format !== 'pdf')
  const chosen = photos.find(({ id }) => id === chosenId)
  if (chosen) return <CropPhoto key={chosen.id} person={person} photo={chosen} />

  return (
    <>
      {record.data.mainPhoto && (
        <CurrentPhoto person={person} fileId={record.data.mainPhoto.fileId} />
      )}
      {photos.length > 0 ? (
        <section className={CARD}>
          <h2 className="text-lg font-semibold text-ink">Choose one of their photos</h2>
          <ul aria-label="Their photos" className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            {photos.map((photo) => (
              <li key={photo.id} className="min-w-0">
                <Link
                  to="/trees/$treeId/people/$personId/main-photo"
                  params={{ treeId, personId }}
                  search={{ photo: photo.id }}
                  className="group flex flex-col gap-1 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                >
                  <Picture
                    fileId={photo.fileId}
                    version="small"
                    description={photoDescription(photo, graph, personId)}
                    className="aspect-square"
                  />
                  {photo.title !== undefined && (
                    <span className="text-sm font-semibold break-words text-ink group-hover:underline">
                      {photo.title}
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-quiet">They have no photos yet. Add one first, then choose it here.</p>
          <Link
            to="/trees/$treeId/people/$personId/photos/new"
            params={{ treeId, personId }}
            className={`self-start ${LINK}`}
          >
            Add photos or documents
          </Link>
        </div>
      )}
      <BackToPerson personId={personId}>Cancel</BackToPerson>
    </>
  )
}

/** The main photo they have now, and removing it. */
function CurrentPhoto({ person, fileId }: { person: TreeGraphPerson; fileId: string }) {
  const { api } = useServices()
  const { user } = useSession()
  const { treeId } = useTree().tree
  const done = useDone(person.id)
  const [asking, setAsking] = useState(false)
  const remove = useMutation({
    mutationFn: async () => {
      await saveMainPhoto(api, user.accessToken, treeId, person.id, undefined)
      await done('removed')
    },
  })
  return (
    <div className="flex flex-wrap items-center gap-4">
      <MainPhoto
        key={fileId}
        fileId={fileId}
        description={`Main photo of ${person.name || 'this person'}`}
        className="size-24 sm:size-32"
      />
      <button
        type="button"
        onClick={() => {
          setAsking(true)
        }}
        className={PILL}
      >
        Remove the main photo
      </button>
      {asking && (
        <ConfirmDialog
          title="Remove the main photo?"
          confirm="Remove the main photo"
          pending="Removing…"
          variant="danger"
          isPending={remove.isPending}
          failure={remove.isError ? failureOf(remove.error) : undefined}
          onConfirm={() => {
            remove.mutate()
          }}
          onClose={() => {
            setAsking(false)
          }}
        >
          <p>It will no longer show beside their name. The photo it came from stays where it is.</p>
          <p>You can put it back for 30 days: open the change in Recent changes and undo it.</p>
        </ConfirmDialog>
      )}
    </div>
  )
}

function CropPhoto({ person, photo }: { person: TreeGraphPerson; photo: MediaSummary }) {
  const { api } = useServices()
  const { user } = useSession()
  const { tree, graph } = useTree()
  const { treeId } = tree
  const links = useFileLinks()
  const done = useDone(person.id)
  // Every photo has both.
  const size: PhotoSize = { width: photo.width ?? 1, height: photo.height ?? 1 }
  const [crop, setCrop] = useState(() => firstCrop(size))
  /** Sent already for this square, so that trying again only saves it. */
  const sent = useRef<{ crop: Crop; file: CheckedFileDetails }>(undefined)

  /** The square cut out of the photo, sent and checked. */
  const send = async () => {
    const version = cropSource(size, crop)
    const url = await links.get(photo.fileId, version)
    if (url === undefined) throw new Error('No such file')
    let whole: Blob
    try {
      whole = await api.downloadFile(url)
    } catch (error) {
      // The next try gets a fresh link, in case this one had stopped working.
      links.forget(photo.fileId, version)
      throw error
    }
    const cut = await prepareCrop(whole, crop, size)
    if (!cut) throw new CannotCrop()
    return uploadFile(api, user.accessToken, treeId, cut)
  }

  const save = useMutation({
    mutationFn: async () => {
      if (sent.current?.crop !== crop) sent.current = { crop, file: await send() }
      const { fileId, size: bytes } = sent.current.file
      await saveMainPhoto(api, user.accessToken, treeId, person.id, {
        fileId,
        size: bytes,
        mediaId: photo.id,
      })
      await done('saved')
    },
    onError: (error) => {
      if (error instanceof FileMissing) sent.current = undefined
    },
  })

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault()
        if (!save.isPending) save.mutate()
      }}
    >
      <Cropper
        key={photo.fileId}
        photo={size}
        fileId={photo.fileId}
        description={photoDescription(photo, graph, person.id)}
        crop={crop}
        onChange={(next) => {
          if (!save.isPending) setCrop(next)
        }}
      />
      {save.isError && <Alert>{failureOf(save.error)}</Alert>}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-5">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? 'Saving…' : 'Save'}
        </Button>
        <Link
          to="/trees/$treeId/people/$personId/main-photo"
          params={{ treeId, personId: person.id }}
          className={`self-start sm:self-center ${LINK}`}
        >
          Choose another photo
        </Link>
        <BackToPerson personId={person.id} className="self-start sm:self-center">
          Cancel
        </BackToPerson>
      </div>
    </form>
  )
}
