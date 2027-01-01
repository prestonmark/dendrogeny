import { hasAtLeastRole, type CheckedFileDetails, type MediaFormat } from '@dendrogeny/domain'
import { useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link, useBlocker, useNavigate } from '@tanstack/react-router'
import { useEffect, useId, useRef, useState } from 'react'
import { Loading } from '../brand/Loading.tsx'
import { ConfirmDialog } from '../history/ConfirmDialog.tsx'
import { useAlive } from '../manage/useAlive.ts'
import { ERROR_TEXT, FIELDSET, HINT, LEGEND } from '../people/form-parts.tsx'
import { PageHeading, usePageTitle } from '../shell/page.tsx'
import { graphKey } from '../shell/queries.ts'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { Alert, Button, FIELD, LABEL, LINK } from '../ui.tsx'
import {
  blankDetails,
  FileMissing,
  mediaFrom,
  NO_DETAILS,
  savePhoto,
  type DetailsErrors,
  type DetailsField,
  type MediaContent,
  type PhotoDetailsForm,
} from './add-form.ts'
import { addFailure } from './failures.ts'
import { FileCard, RemoveButton } from './FileCard.tsx'
import { holdersOf } from './links.ts'
import { FILE_ACCEPT, prepareFile, type PreparedFile, type PrepareProblem } from './prepare.ts'
import { useHolderName } from './sources.ts'
import { uploadFile } from './upload.ts'
import { PREPARE_PROBLEM_WORDS } from './words.ts'

const route = getRouteApi('/_app/trees/$treeId/people/$personId/photos/new')

const HEADING = 'Add photos or documents'
/** More at once would take a phone a long time and a lot of memory. */
const MAX_FILES = 20
/** Files sent at the same time. */
const SENDING_AT_ONCE = 3

/** Adding photos and PDFs to a person (#238), and to others in them. */
export function AddPhotosPage() {
  const { personId } = route.useParams()
  const { tree, graph } = useTree()
  const person = graph.people.find((candidate) => candidate.id === personId)
  usePageTitle(person ? HEADING : 'Person not found')

  if (!person) {
    return (
      <>
        <PageHeading>Person not found</PageHeading>
        <p className="text-quiet">No one in this tree has this address.</p>
        <Link to="/trees/$treeId" params={{ treeId: tree.treeId }} className={`self-start ${LINK}`}>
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
      <ForEditors personId={personId} />
    </>
  )
}

/** Adding them from the page of all photos (#242), linked to no one unless chosen. */
export function AddTreePhotosPage() {
  usePageTitle(HEADING)
  return (
    <>
      <PageHeading>{HEADING}</PageHeading>
      <ForEditors personId={undefined} />
    </>
  )
}

/** Back to where they're being added from: a person's page, or all the tree's photos. */
function BackLink({
  personId,
  label,
  className,
}: {
  personId: string | undefined
  /** What to say instead of where it goes. */
  label?: string
  className: string
}) {
  const { treeId } = useTree().tree
  return personId === undefined ? (
    <Link to="/trees/$treeId/media" params={{ treeId }} className={className}>
      {label ?? 'Back to all photos and documents'}
    </Link>
  ) : (
    <Link to="/trees/$treeId/people/$personId" params={{ treeId, personId }} className={className}>
      {label ?? 'Back to their page'}
    </Link>
  )
}

function ForEditors({ personId }: { personId: string | undefined }) {
  const { tree } = useTree()
  if (!hasAtLeastRole(tree.role, 'editor')) {
    return (
      <>
        <p className="text-quiet">
          Only editors and owners can add photos and documents to this tree.
        </p>
        <BackLink personId={personId} className={`self-start ${LINK}`} />
      </>
    )
  }
  return <AddPhotosForm key={personId} personId={personId} />
}

/** A file chosen, from being made ready to being saved. */
export interface ChosenFile {
  key: string
  /** Its name on this device, which is never sent. */
  name: string
  /** The record it will have, the same however often saving is tried. */
  mediaId: string
  state: 'preparing' | 'refused' | 'ready' | 'saved'
  problem?: PrepareProblem
  format?: MediaFormat
  /** Let go once it's saved, as it can take a lot of memory. */
  prepared?: PreparedFile | undefined
  /** A small picture of it, as a data: address, which the site's rules allow. */
  picture?: string | undefined
  details: PhotoDetailsForm
  errors: DetailsErrors
  /** Once it has been sent and checked, so that it isn't sent twice. */
  uploaded?: CheckedFileDetails | undefined
  /** Whole percent sent, while it's being added. */
  progress?: number | undefined
  failure?: string | undefined
}

const files = (n: number) => `${String(n)} ${n === 1 ? 'file' : 'files'}`

function dataUrl(blob: Blob): Promise<string | undefined> {
  return new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => {
      resolve(typeof reader.result === 'string' ? reader.result : undefined)
    }
    reader.onerror = () => {
      resolve(undefined)
    }
    reader.readAsDataURL(blob)
  })
}

function AddPhotosForm({ personId }: { personId: string | undefined }) {
  const { api } = useServices()
  const { user } = useSession()
  const { tree } = useTree()
  const { treeId } = tree
  const nameOf = useHolderName()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const alive = useAlive()
  const inputId = useId()
  const input = useRef<HTMLInputElement>(null)
  const [chosen, setChosen] = useState<readonly ChosenFile[]>([])
  const [leftOut, setLeftOut] = useState(0)
  const [sending, setSending] = useState(false)
  /** As `sending`, for asking before leaving: known as soon as it changes. */
  const busy = useRef(false)
  const preparing = useRef(Promise.resolve())
  const removed = useRef(new Set<string>())
  const added = useRef({ photos: 0, documents: 0 })
  /** Sending can outlast an access token, so each call uses the latest. */
  const token = useRef(user.accessToken)
  useEffect(() => {
    token.current = user.accessToken
  }, [user.accessToken])

  const patch = (key: string, changes: Partial<ChosenFile>) => {
    setChosen((now) => now.map((file) => (file.key === key ? { ...file, ...changes } : file)))
  }

  const leaving = useBlocker({
    shouldBlockFn: () => busy.current,
    enableBeforeUnload: false,
    withResolver: true,
  })
  useEffect(() => {
    if (!sending) return
    const ask = (event: BeforeUnloadEvent) => {
      event.preventDefault()
    }
    window.addEventListener('beforeunload', ask)
    return () => {
      window.removeEventListener('beforeunload', ask)
    }
  }, [sending])

  async function prepare(key: string, file: File) {
    if (!alive() || removed.current.has(key)) return
    try {
      const result = await prepareFile(file)
      if (!result.ok) {
        patch(key, { state: 'refused', problem: result.reason })
        return
      }
      const { small } = result.versions
      patch(key, {
        state: 'ready',
        prepared: result,
        format: result.format,
        picture: small && (await dataUrl(small)),
        details: blankDetails(result),
      })
    } catch {
      patch(key, { state: 'refused', problem: 'damaged' })
    }
  }

  const choose = (picked: readonly File[]) => {
    const kept = chosen.filter(({ state }) => state === 'preparing' || state === 'ready').length
    const room = Math.max(0, MAX_FILES - kept)
    setLeftOut(Math.max(0, picked.length - room))
    const more = picked.slice(0, room).map((file) => ({ key: crypto.randomUUID(), file }))
    setChosen((now) => [
      ...now,
      ...more.map(({ key, file }): ChosenFile => ({
        key,
        name: file.name,
        mediaId: crypto.randomUUID(),
        state: 'preparing',
        details: NO_DETAILS,
        errors: {},
      })),
    ])
    // One at a time: an open photo can take hundreds of megabytes of memory.
    for (const { key, file } of more) {
      preparing.current = preparing.current.then(() => prepare(key, file))
    }
  }

  const remove = (key: string) => {
    removed.current.add(key)
    setChosen((now) => now.filter((file) => file.key !== key))
    setLeftOut(0)
    input.current?.focus()
  }

  const addAll = async (batch: readonly { file: ChosenFile; make: MakeRecord }[]) => {
    busy.current = true
    setSending(true)
    setLeftOut(0)
    for (const { file } of batch) patch(file.key, { progress: 0, failure: undefined })

    /** Shows why a file couldn't be added. The others carry on. */
    const fail = (key: string, error: unknown) => {
      patch(key, {
        progress: undefined,
        failure: addFailure(error, nameOf),
        ...(error instanceof FileMissing && { uploaded: undefined }),
      })
    }

    /** Sends a file, unless it was sent before, once an earlier one has finished. */
    const send = async (
      { key, prepared, uploaded }: ChosenFile,
      earlier: Promise<unknown> | undefined,
    ) => {
      await earlier
      if (uploaded || !prepared || !alive()) return uploaded
      try {
        const file = await uploadFile(api, token.current, treeId, prepared, (fraction) => {
          patch(key, { progress: Math.floor(fraction * 100) })
        })
        patch(key, { uploaded: file, progress: 100 })
        return file
      } catch (error) {
        fail(key, error)
        return undefined
      }
    }
    const sent: Promise<CheckedFileDetails | undefined>[] = []
    for (const { file } of batch) sent.push(send(file, sent[sent.length - SENDING_AT_ONCE]))

    // Saved one at a time, as each can change the same person and would stop the others, and in
    // the order they were chosen, which is the order they'll show in.
    let saved = 0
    for (const [index, { file, make }] of batch.entries()) {
      const uploaded = await sent[index]
      if (!alive()) break
      if (!uploaded) continue
      patch(file.key, { progress: 100 })
      try {
        const { others } = file.details
        const people = personId === undefined ? others : [personId, ...others]
        const holders = holdersOf(people, file.details)
        await savePhoto(api, token.current, treeId, make(uploaded), holders)
        saved += 1
        added.current[file.format === 'pdf' ? 'documents' : 'photos'] += 1
        patch(file.key, { state: 'saved', progress: undefined, prepared: undefined })
      } catch (error) {
        fail(file.key, error)
      }
    }

    const refresh = async () => {
      if (saved > 0) await queryClient.refetchQueries({ queryKey: graphKey(treeId) })
    }
    if (!alive()) {
      // Left while sending: what was saved by then still shows.
      await refresh()
      return
    }
    if (saved < batch.length) {
      busy.current = false
      setSending(false)
      await refresh()
      return
    }
    await refresh()
    busy.current = false
    if (!alive()) return
    if (personId === undefined) {
      await navigate({
        to: '/trees/$treeId/media',
        params: { treeId },
        state: { addedPhotos: added.current },
      })
    } else {
      await navigate({
        to: '/trees/$treeId/people/$personId',
        params: { treeId, personId },
        state: { addedPhotos: { personId, ...added.current } },
      })
    }
  }

  const fieldId = (key: string, field: DetailsField) => `${inputId}-${key}-${field}`
  /** A field to focus once its error has rendered, so that the two are read together. */
  const focusNext = useRef<string>(undefined)
  useEffect(() => {
    if (focusNext.current === undefined) return
    document.getElementById(focusNext.current)?.focus()
    focusNext.current = undefined
  })

  const ready = chosen.filter(({ state }) => state === 'ready')
  const waitingToBeReady = chosen.filter(({ state }) => state === 'preparing').length
  const toAdd = ready.length + waitingToBeReady
  const savedCount = chosen.filter(({ state }) => state === 'saved').length
  const onlyFailed = toAdd > 0 && ready.length === toAdd && ready.every(({ failure }) => failure)

  const submit = () => {
    if (sending || waitingToBeReady > 0) return
    const batch: { file: ChosenFile; make: MakeRecord }[] = []
    for (const file of ready) {
      if (!file.prepared) continue
      const result = mediaFrom(file.details, file.prepared, file.mediaId)
      if ('record' in result) {
        batch.push({ file, make: result.record })
        continue
      }
      patch(file.key, { errors: result.errors })
      const [first] = FIELDS.filter((field) => result.errors[field] !== undefined)
      if (first) focusNext.current ??= fieldId(file.key, first)
    }
    if (batch.length > 0 && batch.length === ready.length) void addAll(batch)
  }

  return (
    <form
      noValidate
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <div className="flex flex-col gap-2">
        <label htmlFor={inputId} className={LABEL}>
          Choose photos or PDFs
        </label>
        <input
          ref={input}
          id={inputId}
          type="file"
          multiple
          accept={FILE_ACCEPT}
          disabled={sending}
          aria-describedby={`${inputId}-hint`}
          onChange={(event) => {
            const picked = [...(event.target.files ?? [])]
            // So that the same file can be chosen again after removing it.
            event.target.value = ''
            if (picked.length > 0) choose(picked)
          }}
          className={`${FIELD} file:mr-3 file:rounded-full file:border-0 file:bg-highlight file:px-4 file:py-1.5 file:font-semibold file:text-ink ${chosen.length > 0 ? 'text-transparent' : ''}`}
        />
        <p id={`${inputId}-hint`} className={HINT}>
          JPEG, PNG, WebP or PDF, up to 25 MB each. Where a photo was taken is removed before it
          leaves this device. A PDF is kept as it is.
        </p>
        {leftOut > 0 && (
          <Alert>
            You can add {MAX_FILES} at a time, so {leftOut} {leftOut === 1 ? 'was' : 'were'} left
            out.
          </Alert>
        )}
      </div>

      {chosen.map((file) =>
        file.state === 'refused' ? (
          <fieldset key={file.key} className={FIELDSET}>
            <legend className={`${LEGEND} max-w-full break-all`}>{file.name}</legend>
            <p role="alert" className={ERROR_TEXT}>
              {file.problem && PREPARE_PROBLEM_WORDS[file.problem]}
            </p>
            <RemoveButton
              name={file.name}
              onRemove={() => {
                remove(file.key)
              }}
              disabled={sending}
            />
          </fieldset>
        ) : (
          <FileCard
            key={file.key}
            file={file}
            personId={personId}
            sending={sending}
            idOf={(field) => fieldId(file.key, field)}
            onChange={(changes) => {
              // What changed no longer has the error it had.
              const errors = Object.fromEntries(
                Object.entries(file.errors).filter(([field]) => !(field in changes)),
              )
              patch(file.key, { details: { ...file.details, ...changes }, errors })
            }}
            onRemove={() => {
              remove(file.key)
            }}
          />
        ),
      )}

      {sending && (
        <Loading>
          Adding… Keep this page open.
          {savedCount > 0 && ` ${files(savedCount)} added so far.`}
        </Loading>
      )}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-5">
        {toAdd > 0 && (
          <Button type="submit" disabled={sending || waitingToBeReady > 0}>
            {sending ? 'Adding…' : onlyFailed ? `Try ${files(toAdd)} again` : `Add ${files(toAdd)}`}
          </Button>
        )}
        <BackLink
          personId={personId}
          {...(savedCount === 0 && { label: 'Cancel' })}
          className={`self-start sm:self-center ${LINK}`}
        />
      </div>

      {leaving.status === 'blocked' && (
        <ConfirmDialog
          title="Leave while files are being added?"
          confirm="Leave"
          pending="Leaving…"
          isPending={false}
          failure={undefined}
          onConfirm={leaving.proceed}
          onClose={leaving.reset}
        >
          <p>Files that haven&apos;t been added yet won&apos;t be.</p>
        </ConfirmDialog>
      )}
    </form>
  )
}

type MakeRecord = (file: CheckedFileDetails) => MediaContent

const FIELDS: readonly DetailsField[] = ['title', 'date', 'place', 'note']
