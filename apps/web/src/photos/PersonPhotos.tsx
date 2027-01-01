import {
  formatDate,
  hasAtLeastRole,
  type GenealogicalDate,
  type MediaSummary,
} from '@dendrogeny/domain'
import { Link } from '@tanstack/react-router'
import { useId } from 'react'
import { Loading } from '../brand/Loading.tsx'
import { AcornMark } from '../brand/Marks.tsx'
import { Section } from '../people/Section.tsx'
import { LoadError } from '../shell/page.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { Alert, LINK } from '../ui.tsx'
import { photoDescription, useMedia } from './media.ts'
import { Picture } from './Picture.tsx'
import { useOpenDocument } from './use-open-document.ts'
import { sizeWords } from './words.ts'

/**
 * A person's photos and documents (#238), in the order their record has them. Editors and
 * owners can add some, so it shows for them even when there are none.
 */
export function PersonPhotos({
  personId,
  mediaIds,
  hasMainPhoto,
}: {
  personId: string
  mediaIds: readonly string[]
  hasMainPhoto: boolean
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
              <DocumentItem key={document.id} document={document} personId={personId} />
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
      {canAdd && (hasMainPhoto || photos.length > 0) && (
        <Link
          to="/trees/$treeId/people/$personId/main-photo"
          params={{ treeId: tree.treeId, personId }}
          className={`inline-flex min-h-11 items-center self-start ${LINK}`}
        >
          {hasMainPhoto ? 'Change or remove the main photo' : 'Choose a main photo'}
        </Link>
      )}
    </Section>
  )
}

const dateWords = (date: GenealogicalDate | undefined) => (date ? formatDate(date) : undefined)

/** A photo, small, with its title and date, leading to its page. */
function PhotoItem({ photo, personId }: { photo: MediaSummary; personId: string }) {
  const { tree, graph } = useTree()
  const date = dateWords(photo.date)
  return (
    <li className="min-w-0">
      <Link
        to="/trees/$treeId/media/$mediaId"
        params={{ treeId: tree.treeId, mediaId: photo.id }}
        search={{ person: personId }}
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
        {date !== undefined && <span className="text-sm text-quiet">{date}</span>}
      </Link>
    </li>
  )
}

/** A PDF, opened in a new tab, or its page with its details. */
function DocumentItem({ document, personId }: { document: MediaSummary; personId: string }) {
  const { tree } = useTree()
  const { open, failure } = useOpenDocument(document.fileId)
  const title = document.title ?? 'Document'
  const details = [dateWords(document.date), 'PDF', sizeWords(document.size)].filter(
    (part) => part !== undefined,
  )
  return (
    <li className="flex flex-col">
      <button
        type="button"
        onClick={open}
        className={`min-h-11 cursor-pointer self-start text-left break-words ${LINK}`}
      >
        {title}
        <span className="text-sm font-normal"> (opens in a new tab)</span>
      </button>
      <p className="flex flex-wrap items-center gap-x-4 text-sm text-quiet">
        {details.join(', ')}
        <Link
          to="/trees/$treeId/media/$mediaId"
          params={{ treeId: tree.treeId, mediaId: document.id }}
          search={{ person: personId }}
          aria-label={`Details of ${title}`}
          className={`inline-flex min-h-11 items-center ${LINK}`}
        >
          Details
        </Link>
      </p>
      {failure !== undefined && <Alert>{failure}</Alert>}
    </li>
  )
}
