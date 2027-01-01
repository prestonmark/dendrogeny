import {
  formatDate,
  hasAtLeastRole,
  type GenealogicalDate,
  type MediaList,
  type MediaSummary,
} from '@dendrogeny/domain'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useId, useRef, useState } from 'react'
import { ApiError } from '../api.ts'
import { Loading } from '../brand/Loading.tsx'
import { AcornMark } from '../brand/Marks.tsx'
import { listOf, NO_NAME } from '../people/relative-words.ts'
import { Section } from '../people/Section.tsx'
import { LoadError } from '../shell/page.tsx'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { Alert, LINK, SESSION_ENDED } from '../ui.tsx'
import { useFileLinks } from './file-links.ts'
import { sizeWords } from './words.ts'

/** The tree's photos and documents, loaded only once a page has some to show. */
function useMedia(enabled: boolean) {
  const { api } = useServices()
  const { user } = useSession()
  const { tree, graph } = useTree()
  const queryClient = useQueryClient()
  const queryKey = ['media', tree.treeId, graph.treeVersion]
  return useQuery({
    queryKey,
    queryFn: () =>
      api.fetchMedia(user.accessToken, tree.treeId, queryClient.getQueryData<MediaList>(queryKey)),
    // Those already shown stay while a change is loaded.
    placeholderData: keepPreviousData,
    enabled,
  })
}

/**
 * A person's photos and documents (#238), in the order their record has them. Editors and
 * owners can add some, so it shows for them even when there are none.
 */
export function PersonPhotos({
  personId,
  mediaIds,
}: {
  personId: string
  mediaIds: readonly string[]
}) {
  const { tree } = useTree()
  const photosId = useId()
  const documentsId = useId()
  const list = useMedia(mediaIds.length > 0)
  const canAdd = hasAtLeastRole(tree.role, 'editor')
  if (mediaIds.length === 0 && !canAdd) return null

  const byId = new Map((list.data?.media ?? []).map((media) => [media.id, media]))
  const theirs = mediaIds.flatMap((id) => byId.get(id) ?? [])
  const photos = theirs.filter(({ format }) => format !== 'pdf')
  const documents = theirs.filter(({ format }) => format === 'pdf')
  const both = photos.length > 0 && documents.length > 0
  const subheading = both ? 'font-semibold text-ink' : 'sr-only'

  return (
    <Section title="Photos and documents">
      {mediaIds.length > 0 && list.isPending && <Loading>Loading photos…</Loading>}
      {list.isError && (
        <LoadError
          error={list.error}
          what="their photos and documents"
          onRetry={() => {
            void list.refetch()
          }}
        />
      )}
      {photos.length > 0 && (
        <>
          <h3 id={photosId} className={subheading}>
            Photos
          </h3>
          <ul aria-labelledby={photosId} className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            {photos.map((photo) => (
              <PhotoItem key={photo.id} photo={photo} personId={personId} />
            ))}
          </ul>
        </>
      )}
      {documents.length > 0 && (
        <>
          <h3 id={documentsId} className={subheading}>
            Documents
          </h3>
          <ul aria-labelledby={documentsId} className="flex flex-col gap-3">
            {documents.map((document) => (
              <DocumentItem key={document.id} document={document} />
            ))}
          </ul>
        </>
      )}
      {canAdd && (
        <Link
          to="/trees/$treeId/people/$personId/photos/new"
          params={{ treeId: tree.treeId, personId }}
          className={`inline-flex min-h-11 items-center gap-2 self-start ${LINK}`}
        >
          <AcornMark size={18} className="shrink-0" />
          Add photos or documents
        </Link>
      )}
    </Section>
  )
}

const dateWords = (date: GenealogicalDate | undefined) => (date ? formatDate(date) : undefined)

/** A photo, small, with its title and date. */
function PhotoItem({ photo, personId }: { photo: MediaSummary; personId: string }) {
  const { graph } = useTree()
  const names = new Map(graph.people.map(({ id, name }) => [id, name]))
  // Whoever's page this is comes first, then the others by name.
  const nameOf = (id: string) => names.get(id) || NO_NAME
  const others = (photo.people ?? []).filter((id) => id !== personId).map(nameOf)
  const who = [nameOf(personId), ...others.sort((a, b) => a.localeCompare(b))]
  const date = dateWords(photo.date)
  return (
    <li className="flex min-w-0 flex-col gap-1">
      <Picture fileId={photo.fileId} description={`Photo of ${listOf(who)}`} />
      {photo.title !== undefined && (
        <p className="text-sm font-semibold break-words text-ink">{photo.title}</p>
      )}
      {date !== undefined && <p className="text-sm text-quiet">{date}</p>}
    </li>
  )
}

/** Loads the small version as it comes near the screen, so a long list costs little. */
function Picture({ fileId, description }: { fileId: string; description: string }) {
  const links = useFileLinks()
  const image = useRef<HTMLImageElement>(null)
  const alive = useRef(true)
  const retried = useRef(false)
  const [near, setNear] = useState(false)
  const [src, setSrc] = useState<string>()
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  useEffect(() => {
    const element = image.current
    if (!element || near) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some(({ isIntersecting }) => isIntersecting)) setNear(true)
      },
      { rootMargin: '300px' },
    )
    observer.observe(element)
    return () => {
      observer.disconnect()
    }
  }, [near])

  const load = () => {
    links.get(fileId, 'small').then(
      (url) => {
        if (!alive.current) return
        if (url === undefined) setFailed(true)
        else setSrc(url)
      },
      () => {
        if (alive.current) setFailed(true)
      },
    )
  }
  // Once it has a picture, a new link, as after signing in again, isn't a reason to load another.
  const wanted = near && src === undefined && !failed
  useEffect(() => {
    if (wanted) load()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when it's first wanted
  }, [wanted])

  const frame =
    'flex aspect-square w-full items-center justify-center overflow-hidden rounded-xl bg-highlight'
  if (failed) {
    return (
      <div className={`${frame} p-3 text-center text-sm text-ink`}>
        <span className="sr-only">{description}. </span>
        <span>This photo couldn&apos;t be shown.</span>
      </div>
    )
  }
  return (
    <div className={frame}>
      <img
        ref={image}
        src={src}
        alt={description}
        decoding="async"
        onError={() => {
          links.forget(fileId, 'small')
          if (retried.current) {
            setFailed(true)
            return
          }
          // The link may have stopped working, as after the computer slept. Once is enough.
          retried.current = true
          load()
        }}
        className="size-full object-contain text-transparent"
      />
    </div>
  )
}

/** A PDF, opened in a new tab with a link made when it's asked for. */
function DocumentItem({ document }: { document: MediaSummary }) {
  const links = useFileLinks()
  const [failure, setFailure] = useState<string>()
  const details = [dateWords(document.date), 'PDF', sizeWords(document.size)].filter(
    (part) => part !== undefined,
  )

  const open = async () => {
    setFailure(undefined)
    // Opened at once: a browser blocks a tab opened later than the press.
    const tab = window.open('', '_blank')
    if (!tab) {
      setFailure('Your browser blocked the new tab. Allow this site to open tabs, then try again.')
      return
    }
    // The document's tab mustn't be able to reach this one.
    tab.opener = null
    try {
      const url = await links.get(document.fileId, 'original')
      if (url === undefined) throw new Error('No such file')
      tab.location.replace(url)
    } catch (error) {
      tab.close()
      setFailure(
        error instanceof ApiError && error.status === 401
          ? SESSION_ENDED
          : "We couldn't open this document. Please try again.",
      )
    }
  }

  return (
    <li className="flex flex-col gap-1">
      <button
        type="button"
        onClick={() => void open()}
        className={`min-h-11 cursor-pointer self-start text-left break-words ${LINK}`}
      >
        {document.title ?? 'Document'}
        <span className="text-sm font-normal"> (opens in a new tab)</span>
      </button>
      <p className="text-sm text-quiet">{details.join(', ')}</p>
      {failure !== undefined && <Alert>{failure}</Alert>}
    </li>
  )
}
