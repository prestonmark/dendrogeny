import { formatDate, type MediaSummary } from '@dendrogeny/domain'
import { Link } from '@tanstack/react-router'
import type { Ref } from 'react'
import { Loading } from '../brand/Loading.tsx'
import type { MediaSearch } from '../router.tsx'
import { LoadError } from '../shell/page.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { photoDescription, useMedia } from './media.ts'
import { Picture } from './Picture.tsx'
import { sizeWords } from './words.ts'

/**
 * Photos and documents together (#242), each one link to its page: all of a tree's, or those
 * of a family or a source.
 */
export function MediaList({
  label,
  media,
  search,
  aboutOf,
  ref,
}: {
  /** The list's name. */
  label: string
  media: readonly MediaSummary[]
  /** Where they're opened from, for going on to the next. */
  search: MediaSearch
  /** Who or what each is of, in words, where the page doesn't already say. */
  aboutOf?: (media: MediaSummary) => string | undefined
  ref?: Ref<HTMLUListElement>
}) {
  return (
    <ul
      ref={ref}
      aria-label={label}
      className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4"
    >
      {media.map((each) => (
        <MediaItem key={each.id} media={each} search={search} about={aboutOf?.(each)} />
      ))}
    </ul>
  )
}

function MediaItem({
  media,
  search,
  about,
}: {
  media: MediaSummary
  search: MediaSearch
  about: string | undefined
}) {
  const { tree, graph } = useTree()
  const isPhoto = media.format !== 'pdf'
  // Without a title, who it's of is what tells it from others.
  const title = media.title ?? about ?? (isPhoto ? undefined : 'Document')
  const details = [
    title === about ? undefined : about,
    media.date && formatDate(media.date),
    isPhoto ? undefined : `PDF, ${sizeWords(media.size)}`,
  ].filter((line) => line !== undefined)
  return (
    <li className="min-w-0">
      <Link
        to="/trees/$treeId/media/$mediaId"
        params={{ treeId: tree.treeId, mediaId: media.id }}
        search={search}
        className="group flex flex-col gap-1 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        {isPhoto ? (
          <Picture
            fileId={media.fileId}
            version="small"
            // Its words are beside it, unless it has none.
            description={title === undefined ? photoDescription(media, graph, search.person) : ''}
            className="aspect-square"
          />
        ) : (
          <PdfTile />
        )}
        {title !== undefined && (
          <span className="text-sm font-semibold break-words text-ink group-hover:underline">
            {title}
          </span>
        )}
        {details.map((line, index) => (
          <span key={index} className="text-sm break-words text-quiet">
            <span className="sr-only">, </span>
            {line}
          </span>
        ))}
      </Link>
    </li>
  )
}

/** A page with its corner turned down, where a photo would be. */
function PdfTile() {
  return (
    <span className="flex aspect-square w-full items-center justify-center rounded-xl bg-highlight text-quiet">
      <svg viewBox="0 0 24 24" width={56} height={56} aria-hidden="true" focusable="false">
        <path
          d="M6 2.5h8.5L19 7v14.5H6zM14.5 2.5V7H19M9 11h7M9 14h7M9 17h5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      </svg>
    </span>
  )
}

/** The photos and documents a family or source has, in its own order, or nothing. */
export function LinkedMedia({
  label,
  mediaIds = [],
  search,
}: {
  label: string
  mediaIds: readonly string[] | undefined
  search: MediaSearch
}) {
  const list = useMedia(mediaIds.length > 0)
  if (mediaIds.length === 0) return null
  if (list.isPending) return <Loading>Loading photos…</Loading>
  if (list.isError) {
    return (
      <LoadError
        error={list.error}
        what="these photos and documents"
        onRetry={() => {
          void list.refetch()
        }}
      />
    )
  }
  const byId = new Map(list.data.media.map((media) => [media.id, media]))
  const media = mediaIds.flatMap((id) => byId.get(id) ?? [])
  return media.length > 0 && <MediaList label={label} media={media} search={search} />
}
