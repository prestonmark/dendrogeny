import { formatDate, hasAtLeastRole, type Media, type MediaSummary } from '@dendrogeny/domain'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { ApiError } from '../api.ts'
import { Loading } from '../brand/Loading.tsx'
import type { MediaSearch } from '../router.tsx'
import { LoadError, PageHeading, usePageTitle } from '../shell/page.tsx'
import { graphKey } from '../shell/queries.ts'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { Alert, Button, CARD, LINK } from '../ui.tsx'
import type { DetailsErrors, DetailsField, PhotoDetailsForm } from './add-form.ts'
import { familiesIn } from './all-photos.ts'
import { DetailsFields } from './DetailsFields.tsx'
import { detailsOf, editedMedia, isMediaConflict, saveEdits, type Edits } from './edit-form.ts'
import { addFailure } from './failures.ts'
import { holdersOf, type Holder } from './links.ts'
import { peopleIn, photoDescription, useMedia } from './media.ts'
import { MediaNotFound } from './MediaNotFound.tsx'
import { Picture } from './Picture.tsx'
import { useHolderName } from './sources.ts'

const route = getRouteApi('/_app/trees/$treeId/media/$mediaId/edit')

/**
 * Editing what's said of a photo or document, and what it's linked to (#239, #242). If someone else
 * saved it first, their version is shown and saving again replaces it, as for a person (#90).
 */
export function EditPhotoPage() {
  const { mediaId } = route.useParams()
  const from = route.useSearch()
  const { api } = useServices()
  const { user } = useSession()
  const { tree } = useTree()
  const { treeId } = tree
  const canEdit = hasAtLeastRole(tree.role, 'editor')
  const list = useMedia()
  const media = list.data?.media.find(({ id }) => id === mediaId)
  const kind = media?.format === 'pdf' ? 'document' : 'photo'
  usePageTitle(media ? `Edit a ${kind}` : 'Photo or document')

  // Loaded once: a later change to the tree mustn't reset the form.
  const record = useQuery({
    queryKey: ['media-edit', treeId, mediaId],
    queryFn: () => api.fetchMediaRecord(user.accessToken, treeId, mediaId),
    enabled: canEdit && media !== undefined,
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
  })
  // Kept after someone else deletes it, so that the form can say so.
  const [first, setFirst] = useState<{ summary: MediaSummary; record: Media }>()
  if (first === undefined && media && record.data) setFirst({ summary: media, record: record.data })

  const back = (label: string) => (
    <Link
      to="/trees/$treeId/media/$mediaId"
      params={{ treeId, mediaId }}
      search={from}
      className={`self-start sm:self-center ${LINK}`}
    >
      {label}
    </Link>
  )

  if (first && canEdit) {
    return (
      <>
        <PageHeading>Edit this {kind}</PageHeading>
        <EditForm {...first} from={from} cancel={back('Cancel')} />
      </>
    )
  }
  if (!media && !list.isPending && !list.isPlaceholderData && !list.isError) {
    return <MediaNotFound />
  }
  if (!canEdit) {
    return (
      <>
        <PageHeading>Edit this {kind}</PageHeading>
        <p className="text-quiet">
          Only editors and owners can edit photos and documents in this tree.
        </p>
        {back(`Back to the ${kind}`)}
      </>
    )
  }
  const failed = [list, record].find(({ isError }) => isError)
  if (failed) {
    return (
      <>
        <PageHeading>Edit this {kind}</PageHeading>
        <LoadError
          error={failed.error}
          what={`this ${kind}`}
          onRetry={() => {
            void failed.refetch()
          }}
        />
      </>
    )
  }
  return <Loading>Loading…</Loading>
}

const FIELDS: readonly DetailsField[] = ['title', 'date', 'place', 'note']

function EditForm({
  summary,
  record,
  from,
  cancel,
}: {
  summary: MediaSummary
  record: Media
  from: MediaSearch
  cancel: ReactNode
}) {
  const { api } = useServices()
  const { user } = useSession()
  const { tree, graph } = useTree()
  const { treeId } = tree
  const nameOf = useHolderName()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const prefix = useId()
  const isPhoto = record.format !== 'pdf'
  const kind = isPhoto ? 'photo' : 'document'
  /** What the form started with, which says what was linked and unlinked since. */
  const [before] = useState<PhotoDetailsForm>(() =>
    detailsOf(
      record,
      peopleIn(summary, graph, from.person).map(({ id }) => id),
      familiesIn(summary, graph),
      summary.sources,
    ),
  )
  const [details, setDetails] = useState(before)
  const [errors, setErrors] = useState<DetailsErrors>({})
  const [failure, setFailure] = useState<string>()
  /** Someone else's version, once saving has found it. */
  const [latest, setLatest] = useState<Media>()
  const [deleted, setDeleted] = useState(false)

  const idOf = (field: DetailsField) => `${prefix}-${field}`
  /** A field to focus once its error has rendered, so that the two are read together. */
  const focusNext = useRef<string>(undefined)
  useEffect(() => {
    if (focusNext.current === undefined) return
    document.getElementById(focusNext.current)?.focus()
    focusNext.current = undefined
  })

  const onConflict = async () => {
    try {
      setLatest(await api.fetchMediaRecord(user.accessToken, treeId, record.id))
      setFailure(
        `Someone else changed this ${kind} while you were editing. Your changes are still in the form. Check the latest version below, then save again to replace it.`,
      )
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        setDeleted(true)
        setFailure(
          `Someone else deleted this ${kind} while you were editing, so your changes can't be saved.`,
        )
      } else setFailure(NOT_SAVED)
    }
  }

  const save = useMutation({
    mutationFn: async (edits: Edits) => {
      await saveEdits(api, user.accessToken, treeId, edits)
      await queryClient.refetchQueries({ queryKey: graphKey(treeId) })
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['media-record', treeId, record.id] })
      await navigate({
        to: '/trees/$treeId/media/$mediaId',
        params: { treeId, mediaId: record.id },
        search: from,
        state: { savedMediaId: record.id },
        // So that Back from it goes to where it was opened, not to this form.
        replace: true,
      })
    },
    onError: async (error) => {
      if (isMediaConflict(error)) {
        await onConflict()
        return
      }
      setFailure(
        addFailure(error, nameOf, {
          forbidden: 'You can no longer edit photos and documents in this tree.',
          otherwise: NOT_SAVED,
        }),
      )
    },
  })

  const submit = () => {
    setFailure(undefined)
    const base = latest ?? record
    const result = editedMedia(details, base)
    if ('errors' in result) {
      setErrors(result.errors)
      const first = FIELDS.find((field) => result.errors[field] !== undefined)
      if (first) focusNext.current = idOf(first)
      return
    }
    const was = holdersOf(before.others, before)
    const now = holdersOf(details.others, details)
    const missingFrom = (others: readonly Holder[]) => {
      const ids = new Set(others.map(({ id }) => id))
      return ({ id }: Holder) => !ids.has(id)
    }
    save.mutate({
      base,
      record: result.record,
      link: now.filter(missingFrom(was)),
      unlink: was.filter(missingFrom(now)),
    })
  }

  return (
    <form
      noValidate
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault()
        if (!save.isPending && !deleted) submit()
      }}
    >
      <div className={CARD}>
        {isPhoto && !deleted && (
          <Picture
            fileId={record.fileId}
            version="small"
            atOnce
            description={photoDescription(summary, graph, from.person)}
            className="h-48"
          />
        )}
        <DetailsFields
          isPhoto={isPhoto}
          details={details}
          errors={errors}
          idOf={idOf}
          onChange={(changes) => {
            setDetails((now) => ({ ...now, ...changes }))
            // What changed no longer has the error it had.
            setErrors((now) =>
              Object.fromEntries(Object.entries(now).filter(([field]) => !(field in changes))),
            )
          }}
        />
      </div>
      {failure !== undefined && <Alert>{failure}</Alert>}
      {latest && !deleted && <LatestVersion media={latest} />}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-5">
        <Button type="submit" disabled={save.isPending || deleted}>
          {save.isPending ? 'Saving…' : 'Save'}
        </Button>
        {deleted ? (
          <Link to="/trees/$treeId" params={{ treeId }} className={`self-start ${LINK}`}>
            Back to the tree
          </Link>
        ) : (
          cancel
        )}
      </div>
    </form>
  )
}

const NOT_SAVED = "We couldn't save your changes. Please try again."

/** Someone else's version, in brief. */
function LatestVersion({ media }: { media: Media }) {
  const headingId = useId()
  const lines = [
    media.title,
    media.date && formatDate(media.date),
    media.place?.name,
    ...(media.notes ?? []),
  ].filter((line) => line !== undefined)
  return (
    <section aria-labelledby={headingId} className={CARD}>
      <h2 id={headingId} className="text-lg font-semibold text-ink">
        The latest version
      </h2>
      {lines.length === 0 && <p className="text-quiet">It has no details.</p>}
      {lines.map((line, index) => (
        <p key={index} className="break-words whitespace-pre-line text-ink">
          {line}
        </p>
      ))}
    </section>
  )
}
