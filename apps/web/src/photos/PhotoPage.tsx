import { formatDate, hasAtLeastRole, type MediaSummary } from '@dendrogeny/domain'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link, useLocation, useNavigate } from '@tanstack/react-router'
import {
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type TouchEvent,
} from 'react'
import { ApiError } from '../api.ts'
import { Loading } from '../brand/Loading.tsx'
import { ConfirmDialog } from '../history/ConfirmDialog.tsx'
import { useAlive } from '../manage/useAlive.ts'
import { isConflict, saveFailure } from '../people/failures.ts'
import { PersonLink } from '../people/PersonLink.tsx'
import { listOf } from '../people/relative-words.ts'
import type { MediaSearch } from '../router.tsx'
import { LoadError, PageHeading, usePageTitle } from '../shell/page.tsx'
import { graphKey } from '../shell/queries.ts'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { Alert, Button, CARD, LINK, PILL, SESSION_ENDED, Status } from '../ui.tsx'
import { chooseMedia, EVERYTHING, familiesIn, familyWords } from './all-photos.ts'
import { downloadName } from './edit-form.ts'
import { useFileLinks } from './file-links.ts'
import { fetchHolder, type Holder } from './links.ts'
import { useLastLook } from './look.ts'
import { peopleIn, photoDescription, useMedia } from './media.ts'
import { MediaNotFound } from './MediaNotFound.tsx'
import { Picture } from './Picture.tsx'
import { useSourceTitles } from './sources.ts'
import { useOpenDocument } from './use-open-document.ts'
import { sizeWords } from './words.ts'

const route = getRouteApi('/_app/trees/$treeId/media/$mediaId')

/**
 * One photo or document (#239), at an address members can send each other. Opened from a
 * person, a family or source on their page, or the page of all photos (#242), it goes on to
 * the others there.
 */
export function PhotoPage() {
  const { mediaId } = route.useParams()
  const from = route.useSearch()
  const list = useMedia()
  const media = list.data?.media.find(({ id }) => id === mediaId)
  const kind = media?.format === 'pdf' ? 'Document' : 'Photo'
  // Never its title: browser history is kept on disk.
  usePageTitle(media ? kind : 'Photo or document')

  if (!media) {
    if (list.isError) {
      return (
        <>
          <PageHeading>Photo or document</PageHeading>
          <LoadError
            error={list.error}
            what="this photo or document"
            onRetry={() => {
              void list.refetch()
            }}
          />
        </>
      )
    }
    if (list.isPending || list.isPlaceholderData) return <Loading>Loading…</Loading>
    return <MediaNotFound />
  }
  return <MediaView media={media} all={list.data?.media ?? []} from={from} />
}

function MediaView({
  media,
  all,
  from,
}: {
  media: MediaSummary
  all: readonly MediaSummary[]
  /** Where it was opened from. */
  from: MediaSearch
}) {
  const { api } = useServices()
  const { user } = useSession()
  const { tree, graph } = useTree()
  const { treeId } = tree
  const isPhoto = media.format !== 'pdf'
  const people = peopleIn(media, graph, from.person)
  const person = graph.people.find(({ id }) => id === from.person)
  const families = familiesIn(media, graph)
  const { sources = [] } = media
  const none = people.length + families.length + sources.length === 0
  const saved = useLocation({ select: (location) => location.state.savedMediaId })

  const record = useQuery({
    queryKey: ['media-record', treeId, media.id, graph.treeVersion],
    queryFn: () => api.fetchMediaRecord(user.accessToken, treeId, media.id),
  })

  return (
    <>
      {person && (
        <Link
          to="/trees/$treeId/people/$personId"
          params={{ treeId, personId: person.id }}
          className={`self-start ${LINK}`}
        >
          Back to {person.name || 'their page'}
        </Link>
      )}
      {from.from === 'all' && (
        <Link to="/trees/$treeId/media" params={{ treeId }} className={`self-start ${LINK}`}>
          Back to all photos and documents
        </Link>
      )}
      <PageHeading>{media.title ?? (isPhoto ? 'Photo' : 'Document')}</PageHeading>
      {saved === media.id && <Status>Your changes are saved.</Status>}
      {isPhoto ? (
        <PhotoViewer photo={media} all={all} from={from} />
      ) : (
        <DocumentOpener document={media} />
      )}

      <section aria-label="Details" className={CARD}>
        {media.date && <p className="text-ink">{formatDate(media.date)}</p>}
        {media.place !== undefined && <p className="text-ink">{media.place}</p>}
        {record.data?.notes?.map((note, index) => (
          <p key={index} className="break-words whitespace-pre-line text-ink">
            {note}
          </p>
        ))}
        {record.isError && (
          <LoadError
            error={record.error}
            what="all its details"
            onRetry={() => {
              void record.refetch()
            }}
          />
        )}
        {people.length > 0 && (
          <Linked heading={isPhoto ? 'In this photo' : 'About'}>
            {people.map(({ id }) => (
              <li key={id}>
                <PersonLink personId={id} />
              </li>
            ))}
          </Linked>
        )}
        {families.length > 0 && (
          <Linked heading="Families">
            {families.map((id) => (
              <li key={id}>
                <FamilyLink familyId={id} />
              </li>
            ))}
          </Linked>
        )}
        {sources.length > 0 && <LinkedSources sourceIds={sources} />}
        {none && <p className="text-quiet">No one is linked to it.</p>}
      </section>

      <MediaActions
        // Keyed so that nothing, such as a failed download, carries over to the next photo.
        key={media.id}
        media={media}
        from={from}
        version={record.data?.version}
      />
    </>
  )
}

/** What it's linked to of one kind, under a heading. */
function Linked({ heading, children }: { heading: string; children: ReactNode }) {
  const headingId = useId()
  return (
    <>
      <h2 id={headingId} className="font-semibold text-ink">
        {heading}
      </h2>
      <ul aria-labelledby={headingId} className="grid gap-3 sm:grid-cols-2">
        {children}
      </ul>
    </>
  )
}

/** A family by its partners, each leading to their page, or in words when it has none. */
function FamilyLink({ familyId }: { familyId: string }) {
  const { graph } = useTree()
  const [first, second] = graph.families.find(({ id }) => id === familyId)?.partners ?? []
  if (first === undefined) return familyWords(graph, familyId)
  return (
    <>
      <PersonLink personId={first} years={false} />
      {second === undefined ? (
        ', partner not recorded'
      ) : (
        <>
          {' and '}
          <PersonLink personId={second} years={false} />
        </>
      )}
    </>
  )
}

function LinkedSources({ sourceIds }: { sourceIds: readonly string[] }) {
  return (
    <Linked heading="Sources">
      {useSourceTitles(sourceIds).map(({ id, title }) => (
        <li key={id} className="break-words">
          {title}
        </li>
      ))}
    </Linked>
  )
}

/**
 * The photos that Next and Previous go through: those of the family, source or person it was
 * opened from, or all of them as they were last listed (#242).
 */
function usePhotosBeside(
  photo: MediaSummary,
  all: readonly MediaSummary[],
  from: MediaSearch,
): MediaSummary[] {
  const { api } = useServices()
  const { user } = useSession()
  const { tree, graph } = useTree()
  const { treeId } = tree
  const look = useLastLook()
  const fromAll = from.from === 'all'
  const everything = useMemo(() => {
    if (!fromAll) return []
    const listed = chooseMedia(all, graph, look)
    // Opened from a link, or edited since, it may not be among those last listed.
    return listed.some(({ id }) => id === photo.id) ? listed : chooseMedia(all, graph, EVERYTHING)
  }, [fromAll, all, graph, look, photo.id])

  const holder: Holder | undefined = fromAll
    ? undefined
    : from.family !== undefined
      ? { type: 'family', id: from.family }
      : from.source !== undefined
        ? { type: 'source', id: from.source }
        : from.person !== undefined
          ? { type: 'person', id: from.person }
          : undefined
  // The same query as their page's, so it's usually loaded already.
  const record = useQuery({
    queryKey: [holder?.type, treeId, holder?.id, graph.treeVersion],
    queryFn: async () =>
      holder ? (await fetchHolder(api, user.accessToken, treeId, holder)).record : null,
    enabled: holder !== undefined,
  })
  const byId = new Map(all.map((each) => [each.id, each]))
  const theirs = (record.data?.media ?? []).flatMap((id) => byId.get(id) ?? [])
  return (fromAll ? everything : theirs).filter(({ format }) => format !== 'pdf')
}

/** How far a finger goes across to mean the next photo, in pixels. */
const SWIPE = 60

/** The photo, and going on to others where it was opened from. */
function PhotoViewer({
  photo,
  all,
  from,
}: {
  photo: MediaSummary
  all: readonly MediaSummary[]
  from: MediaSearch
}) {
  const { tree, graph } = useTree()
  const { treeId } = tree
  const navigate = useNavigate()
  const links = useFileLinks()
  const start = useRef<{ x: number; y: number }>(undefined)

  const photos = usePhotosBeside(photo, all, from)
  const index = photos.findIndex(({ id }) => id === photo.id)
  const [before, after] = index < 0 ? [] : [photos[index - 1], photos[index + 1]]

  const goTo = (next: MediaSummary | undefined) => {
    if (!next) return
    void navigate({
      to: '/trees/$treeId/media/$mediaId',
      params: { treeId, mediaId: next.id },
      search: from,
      // So that Back goes to where it was opened, however many were looked at.
      replace: true,
    })
  }

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const at = event.target
    if (at instanceof Element && at.closest('input, textarea, select, dialog')) return
    if (event.key === 'ArrowLeft') goTo(before)
    if (event.key === 'ArrowRight') goTo(after)
  })
  useEffect(() => {
    const listen = (event: KeyboardEvent) => {
      onKey(event)
    }
    window.addEventListener('keydown', listen)
    return () => {
      window.removeEventListener('keydown', listen)
    }
  }, [])

  // Links to those either side, so that going on to one starts sooner.
  const beside = [before?.fileId, after?.fileId].filter((id) => id !== undefined).join(' ')
  useEffect(() => {
    for (const fileId of beside.split(' ')) {
      if (fileId !== '') links.get(fileId, 'preview').catch(() => undefined)
    }
  }, [beside, links])

  const onTouchStart = ({ touches }: TouchEvent) => {
    const touch = touches[0]
    // Two fingers are a pinch, and one on a photo already enlarged moves it about.
    const enlarged = (window.visualViewport?.scale ?? 1) > 1.05
    start.current =
      touch && touches.length === 1 && !enlarged
        ? { x: touch.clientX, y: touch.clientY }
        : undefined
  }
  const onTouchEnd = ({ changedTouches }: TouchEvent) => {
    const touch = changedTouches[0]
    const from = start.current
    start.current = undefined
    if (!touch || !from) return
    const [across, down] = [touch.clientX - from.x, touch.clientY - from.y]
    if (Math.abs(across) < SWIPE || Math.abs(across) < 2 * Math.abs(down)) return
    goTo(across < 0 ? after : before)
  }

  const step = (words: string, next: MediaSummary | undefined) => (
    <button
      type="button"
      // Not `disabled`, which would lose the keyboard's place at the last one.
      aria-disabled={next === undefined}
      aria-label={`${words} photo`}
      onClick={() => {
        goTo(next)
      }}
      className={`${PILL} aria-disabled:cursor-not-allowed aria-disabled:opacity-50`}
    >
      {words}
    </button>
  )

  return (
    <div className="flex flex-col gap-3">
      <div onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        <Picture
          key={photo.fileId}
          fileId={photo.fileId}
          version="preview"
          atOnce
          description={photoDescription(photo, graph, from.person)}
          className="max-h-[calc(100dvh-13rem)]"
          style={{ aspectRatio: `${String(photo.width ?? 1)} / ${String(photo.height ?? 1)}` }}
        />
      </div>
      {index >= 0 && photos.length > 1 && (
        <div className="flex items-center justify-between gap-3">
          {step('Previous', before)}
          <p role="status" className="text-quiet">
            <span>
              {index + 1} of {photos.length}
            </span>
            {photo.title !== undefined && <span className="sr-only">: {photo.title}</span>}
          </p>
          {step('Next', after)}
        </div>
      )}
    </div>
  )
}

function DocumentOpener({ document }: { document: MediaSummary }) {
  const { open, failure } = useOpenDocument(document.fileId)
  return (
    <div className="flex flex-col gap-3">
      <p className="text-quiet">PDF, {sizeWords(document.size)}</p>
      <Button onClick={open}>Open the document (opens in a new tab)</Button>
      {failure !== undefined && <Alert>{failure}</Alert>}
    </div>
  )
}

/** Downloading, for any member, and editing and deleting, for editors and owners. */
function MediaActions({
  media,
  from,
  version,
}: {
  media: MediaSummary
  from: MediaSearch
  /** The record's version, once loaded. */
  version: number | undefined
}) {
  const { api } = useServices()
  const { tree, graph } = useTree()
  const links = useFileLinks()
  const alive = useAlive()
  const [download, setDownload] = useState<{ busy: boolean; failure?: string }>({ busy: false })
  const [deleting, setDeleting] = useState(false)
  const canEdit = hasAtLeastRole(tree.role, 'editor')
  const isPhoto = media.format !== 'pdf'
  const person = graph.people.find(({ id }) => id === from.person)

  const save = async () => {
    setDownload({ busy: true })
    try {
      const url = await links.get(media.fileId, 'original')
      if (url === undefined) throw new Error('No such file')
      const file = await api.downloadFile(url)
      if (!alive()) return
      saveAs(file, downloadName(media))
      setDownload({ busy: false })
    } catch (error) {
      // The next try gets a fresh link, in case this one had stopped working.
      links.forget(media.fileId, 'original')
      if (!alive()) return
      const ended = error instanceof ApiError && error.status === 401
      setDownload({
        busy: false,
        failure: ended ? SESSION_ENDED : "We couldn't download this. Please try again.",
      })
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={download.busy} onClick={() => void save()} className={PILL}>
          {download.busy ? 'Downloading…' : 'Download'}
        </button>
        {canEdit && (
          <Link
            to="/trees/$treeId/media/$mediaId/edit"
            params={{ treeId: tree.treeId, mediaId: media.id }}
            search={from}
            className={PILL}
          >
            Edit
          </Link>
        )}
        {canEdit && isPhoto && person && media.people?.includes(person.id) && (
          <Link
            to="/trees/$treeId/people/$personId/main-photo"
            params={{ treeId: tree.treeId, personId: person.id }}
            search={{ photo: media.id }}
            aria-label={`Use as main photo of ${person.name || 'this person'}`}
            className={PILL}
          >
            Use as main photo
          </Link>
        )}
        {canEdit && version !== undefined && (
          <button
            type="button"
            onClick={() => {
              setDeleting(true)
            }}
            className={PILL}
          >
            Delete
          </button>
        )}
      </div>
      {download.failure !== undefined && <Alert>{download.failure}</Alert>}
      {deleting && version !== undefined && (
        <DeleteMedia
          media={media}
          from={from}
          version={version}
          onClose={() => {
            setDeleting(false)
          }}
        />
      )}
    </div>
  )
}

/** Gives the browser a file to save, under a name. */
function saveAs(file: Blob, name: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download = name
  link.click()
  // Some browsers are still reading it after the click.
  setTimeout(() => {
    URL.revokeObjectURL(link.href)
  }, 60_000)
}

function DeleteMedia({
  media,
  from,
  version,
  onClose,
}: {
  media: MediaSummary
  from: MediaSearch
  version: number
  onClose: () => void
}) {
  const { api } = useServices()
  const { user } = useSession()
  const { tree, graph } = useTree()
  const { treeId } = tree
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const isPhoto = media.format !== 'pdf'
  const kind = isPhoto ? 'photo' : 'document'
  const people = peopleIn(media, graph, from.person)
  const families = familiesIn(media, graph).map((id) => familyWords(graph, id) ?? '')
  const sources = useSourceTitles(media.sources ?? []).map(({ title }) => title)
  const mainPhotos = peopleIn({ ...media, people: media.mainPhotoOf }, graph, from.person)

  const remove = useMutation({
    mutationFn: () =>
      api.saveChanges(user.accessToken, treeId, [
        { action: 'delete', type: 'media', id: media.id, version },
      ]),
    onSuccess: async ({ entryId }) => {
      const deletedMedia = { isPhoto, ...(entryId !== undefined && { entryId }) }
      const inTree = graph.people.some(({ id }) => id === from.person)
      const personId = from.from === 'all' ? undefined : inTree ? from.person : people[0]?.id
      // Away from its page first, so it never says it can't be found. Back mustn't lead to it.
      if (personId !== undefined) {
        await navigate({
          to: '/trees/$treeId/people/$personId',
          params: { treeId, personId },
          state: { deletedMedia: { personId, ...deletedMedia } },
          replace: true,
        })
      } else {
        await navigate({
          to: '/trees/$treeId/media',
          params: { treeId },
          state: { deletedMedia },
          replace: true,
        })
      }
      await queryClient.refetchQueries({ queryKey: graphKey(treeId) })
    },
    onError: (error) => {
      if (isConflict(error)) {
        void queryClient.invalidateQueries({ queryKey: ['media-record', treeId, media.id] })
        void queryClient.invalidateQueries({ queryKey: graphKey(treeId) })
      }
    },
  })

  return (
    <ConfirmDialog
      title={`Delete this ${kind}?`}
      confirm={`Delete the ${kind}`}
      pending="Deleting…"
      variant="danger"
      isPending={remove.isPending}
      failure={
        remove.isError
          ? isConflict(remove.error)
            ? `Someone else changed this ${kind} just now. Close this and check it, then delete it again if you still want to.`
            : saveFailure(remove.error, {
                forbidden: 'You can no longer delete photos and documents in this tree.',
                otherwise: `We couldn't delete this ${kind}. Please try again.`,
              })
          : undefined
      }
      onConfirm={() => {
        remove.mutate()
      }}
      onClose={onClose}
    >
      {people.length > 0 && (
        <p>
          It will no longer be on the {people.length === 1 ? 'page' : 'pages'} of{' '}
          {listOf(people.map(({ name }) => name))}.
        </p>
      )}
      {families.length > 0 && (
        <p>
          It will no longer be with the {families.length === 1 ? 'family' : 'families'} of{' '}
          {families.join('; ')}.
        </p>
      )}
      {sources.length > 0 && (
        <p>
          It will no longer be with the {sources.length === 1 ? 'source' : 'sources'}{' '}
          {listOf(sources)}.
        </p>
      )}
      {mainPhotos.length > 0 && (
        <p>
          The main {mainPhotos.length === 1 ? 'photo' : 'photos'} of{' '}
          {listOf(mainPhotos.map(({ name }) => name))} {mainPhotos.length === 1 ? 'stays' : 'stay'}.
        </p>
      )}
      <p>
        You can put it back for 30 days: open the change in Recent changes and undo it. After that
        the file is gone.
      </p>
    </ConfirmDialog>
  )
}
