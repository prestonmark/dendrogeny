import { hasAtLeastRole, type MediaSummary, type TreeGraph } from '@dendrogeny/domain'
import { Link, useLocation } from '@tanstack/react-router'
import { useEffect, useId, useMemo, useRef } from 'react'
import { Loading } from '../brand/Loading.tsx'
import { AcornMark } from '../brand/Marks.tsx'
import { listOf } from '../people/relative-words.ts'
import { LoadError, PageHeading, usePageTitle } from '../shell/page.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { Button, FIELD, LABEL, LINK, PILL, Status } from '../ui.tsx'
import { chooseMedia, EVERYTHING, familiesIn, familyWords, type Look } from './all-photos.ts'
import { DeletedNotice } from './DeletedNotice.tsx'
import { PAGE, useView } from './look.ts'
import { peopleIn, useMedia } from './media.ts'
import { MediaList } from './MediaList.tsx'
import { addedWords } from './words.ts'

const HEADING = 'Photos and documents'
const FROM_ALL = { from: 'all' } as const

/** Every photo and document in the tree (#242), to sort, narrow and search. */
export function AllPhotosPage() {
  usePageTitle(HEADING)
  const { tree } = useTree()
  const list = useMedia()
  const added = useLocation({ select: (location) => location.state.addedPhotos })
  const deleted = useLocation({ select: (location) => location.state.deletedMedia })
  return (
    <>
      <PageHeading>{HEADING}</PageHeading>
      {added && added.personId === undefined && <Status>{addedWords(added)}</Status>}
      {deleted && deleted.personId === undefined && <DeletedNotice {...deleted} />}
      {hasAtLeastRole(tree.role, 'editor') && (
        <Link
          to="/trees/$treeId/media/new"
          params={{ treeId: tree.treeId }}
          className={`inline-flex min-h-11 items-center gap-2 self-start ${LINK}`}
        >
          <AcornMark size={18} className="shrink-0" />
          Add photos or documents
        </Link>
      )}
      {list.data ? (
        list.data.media.length > 0 ? (
          <AllMedia key={tree.treeId} all={list.data.media} />
        ) : (
          <p className="text-quiet">This tree has no photos or documents yet.</p>
        )
      ) : list.isError ? (
        <LoadError
          error={list.error}
          what="the photos and documents"
          onRetry={() => {
            void list.refetch()
          }}
        />
      ) : (
        <Loading>Loading photos and documents…</Loading>
      )}
    </>
  )
}

const SHOWS: readonly (readonly [Look['show'], string])[] = [
  ['all', 'Everything'],
  ['photos', 'Photos'],
  ['documents', 'Documents'],
  ['unlinked', 'Linked to no one'],
]
const SORTS: readonly (readonly [Look['sort'], string])[] = [
  ['added', 'Newest added'],
  ['taken', 'Date taken, oldest first'],
]

/** How many there are, and how many of them are shown. */
function countWords(shown: number, total: number): string {
  if (total === 0) return 'No photos or documents match.'
  if (total === 1) return '1 photo or document'
  const all = `${String(total)} photos and documents`
  return shown < total ? `Showing ${String(shown)} of ${all}` : all
}

/** More names than this are counted. */
const MAX_NAMES = 3

/** Who it's linked to, or else which family. */
function aboutWords(media: MediaSummary, graph: TreeGraph): string | undefined {
  const names = peopleIn(media, graph).map(({ name }) => name)
  if (names.length > MAX_NAMES) {
    const others = names.length - MAX_NAMES + 1
    return listOf([...names.slice(0, MAX_NAMES - 1), `${String(others)} others`])
  }
  if (names.length > 0) return listOf(names)
  const [family] = familiesIn(media, graph)
  return family === undefined ? undefined : familyWords(graph, family)
}

function AllMedia({ all }: { all: readonly MediaSummary[] }) {
  const { graph } = useTree()
  const [{ look, shown }, setView] = useView()
  const found = useMemo(() => chooseMedia(all, graph, look), [all, graph, look])
  const page = found.slice(0, shown)
  const searchId = useId()
  const searchBox = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)

  const change = (changes: Partial<Look>) => {
    setView({ look: { ...look, ...changes }, shown: PAGE })
  }

  /** The first of those just added to the list, which takes the keyboard from the button. */
  const focusNext = useRef<number>(undefined)
  useEffect(() => {
    if (focusNext.current === undefined) return
    list.current?.querySelectorAll('a')[focusNext.current]?.focus()
    focusNext.current = undefined
  })

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr]">
        <div className="flex flex-col gap-1 sm:col-span-2 lg:col-span-1">
          <label htmlFor={searchId} className={LABEL}>
            Search by title, place or person
          </label>
          <input
            ref={searchBox}
            id={searchId}
            type="search"
            autoComplete="off"
            spellCheck={false}
            value={look.text}
            onChange={(event) => {
              change({ text: event.target.value })
            }}
            className={FIELD}
          />
        </div>
        <Choice
          label="Show"
          options={SHOWS}
          value={look.show}
          onChange={(show) => {
            change({ show })
          }}
        />
        <Choice
          label="Sort by"
          options={SORTS}
          value={look.sort}
          onChange={(sort) => {
            change({ sort })
          }}
        />
      </div>
      <Status>{countWords(page.length, found.length)}</Status>
      {found.length === 0 ? (
        <button
          type="button"
          onClick={() => {
            setView({ look: EVERYTHING, shown: PAGE })
            // This button goes, so the keyboard carries on from the search.
            searchBox.current?.focus()
          }}
          className={`self-start ${PILL}`}
        >
          Show everything
        </button>
      ) : (
        <MediaList
          ref={list}
          label={HEADING}
          media={page}
          search={FROM_ALL}
          aboutOf={(media) => aboutWords(media, graph)}
        />
      )}
      {page.length < found.length && (
        <Button
          onClick={() => {
            focusNext.current = page.length
            setView({ look, shown: page.length + PAGE })
          }}
        >
          Show more
        </Button>
      )}
    </>
  )
}

function Choice<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: readonly (readonly [T, string])[]
  value: T
  onChange: (value: T) => void
}) {
  const id = useId()
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => {
          const chosen = options.find(([option]) => option === event.target.value)
          if (chosen) onChange(chosen[0])
        }}
        className={FIELD}
      >
        {options.map(([option, words]) => (
          <option key={option} value={option}>
            {words}
          </option>
        ))}
      </select>
    </div>
  )
}
