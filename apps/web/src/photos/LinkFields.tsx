import { MAX_LINKS_PER_MEDIA } from '@dendrogeny/domain'
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { Loading } from '../brand/Loading.tsx'
import { HINT, SMALL_BUTTON } from '../people/form-parts.tsx'
import { ChoiceField } from '../search/ChoiceField.tsx'
import type { FoundWords } from '../search/combobox.tsx'
import { PersonField } from '../search/PersonField.tsx'
import { LoadError } from '../shell/page.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { LABEL } from '../ui.tsx'
import type { LinkedPart, PhotoDetailsForm } from './add-form.ts'
import { familyChoices, familyWords, sourceChoices } from './all-photos.ts'
import { useSources } from './sources.ts'

const FAMILY_WORDS: FoundWords = {
  none: 'No families found',
  one: '1 family found',
  many: 'families',
  narrow: 'Add more of a name to narrow it down.',
}
const SOURCE_WORDS: FoundWords = {
  none: 'No sources found',
  one: '1 source found',
  many: 'sources',
  narrow: 'Add more of the title to narrow it down.',
}

/**
 * The people, families and sources a photo or document is linked to, and boxes to link more.
 * Most are only of people, so families and sources wait behind a button (#242).
 */
export function LinkFields({
  isPhoto,
  always,
  details,
  onChange,
}: {
  isPhoto: boolean
  /** Someone who can't be unlinked: whose page it's added from. */
  always: string | undefined
  details: PhotoDetailsForm
  onChange: (changes: Partial<PhotoDetailsForm>) => void
}) {
  const { graph } = useTree()
  const familyFieldId = useId()
  const more = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(details.families.length + details.sources.length > 0)
  const [said, setSaid] = useState('')
  const families = useMemo(() => (open ? familyChoices(graph) : undefined), [open, graph])
  const list = useSources(open)
  const sources = useMemo(() => list.data && sourceChoices(list.data.sources), [list.data])

  // The button pressed has gone, so the keyboard carries on from what it opened.
  const pressed = useRef(false)
  useEffect(() => {
    if (!open || !pressed.current) return
    pressed.current = false
    const first = document.getElementById(familyFieldId) ?? more.current
    first?.focus()
  }, [open, familyFieldId])

  const personName = (id: string) =>
    graph.people.find((person) => person.id === id)?.name || 'No name recorded'
  const nameOf: Record<LinkedPart, (id: string) => string> = {
    others: personName,
    families: (id) => familyWords(graph, id) ?? 'A family no longer in the tree',
    sources: (id) =>
      list.data?.sources.find((source) => source.id === id)?.title ??
      (list.isPending ? 'Loading source…' : 'Source not available'),
  }

  const link = (part: LinkedPart, id: string) => {
    const name = nameOf[part](id)
    if (id === always || details[part].includes(id)) {
      setSaid(`${name} is already linked.`)
      return
    }
    onChange({ [part]: [...details[part], id] })
    setSaid(`${name} linked.`)
  }
  const group = (part: LinkedPart) => ({
    ids: details[part],
    nameOf: nameOf[part],
    onUnlink: (id: string) => {
      onChange({ [part]: details[part].filter((other) => other !== id) })
      setSaid(`${nameOf[part](id)} unlinked.`)
    },
  })

  const people = details.others.length + (always === undefined ? 0 : 1)
  const full = people + details.families.length + details.sources.length >= MAX_LINKS_PER_MEDIA
  const noFamilies = graph.families.length === 0
  const noSources = list.data?.sources.length === 0

  return (
    <>
      <LinkedGroup
        {...group('others')}
        heading={isPhoto ? 'In this photo' : 'About'}
        first={always === undefined ? undefined : personName(always)}
      >
        {!full && (
          <PersonField
            graph={graph}
            label={
              isPhoto
                ? people > 0
                  ? 'Who else is in it?'
                  : 'Who is in it?'
                : people > 0
                  ? 'Who else is it about?'
                  : 'Who is it about?'
            }
            personId={undefined}
            afterPick="clear"
            onPick={(id) => {
              link('others', id)
            }}
          />
        )}
      </LinkedGroup>

      {open ? (
        <div ref={more} tabIndex={-1} className="flex flex-col gap-4 focus:outline-none">
          {!noFamilies && (
            <LinkedGroup {...group('families')} heading="Families">
              {!full && families && (
                <ChoiceField
                  id={familyFieldId}
                  label="Link a family"
                  placeholder="Type the name of someone in it"
                  choices={families}
                  words={FAMILY_WORDS}
                  onPick={(id) => {
                    link('families', id)
                  }}
                />
              )}
            </LinkedGroup>
          )}
          {list.isError && (
            <LoadError
              error={list.error}
              what="this tree's sources"
              onRetry={() => {
                void list.refetch()
              }}
            />
          )}
          {list.isPending && <Loading>Loading sources…</Loading>}
          {(details.sources.length > 0 || (sources && !noSources)) && (
            <LinkedGroup {...group('sources')} heading="Sources">
              {!full && sources && !noSources && (
                <ChoiceField
                  label="Link a source"
                  placeholder="Type part of its title"
                  choices={sources}
                  words={SOURCE_WORDS}
                  onPick={(id) => {
                    link('sources', id)
                  }}
                />
              )}
            </LinkedGroup>
          )}
          {noFamilies && noSources && (
            <p className={HINT}>This tree has no families or sources yet.</p>
          )}
        </div>
      ) : (
        !full && (
          <button
            type="button"
            onClick={() => {
              pressed.current = true
              setOpen(true)
            }}
            className={SMALL_BUTTON}
          >
            Link a family or source
          </button>
        )
      )}
      {full && (
        <p className={HINT}>
          That&apos;s {MAX_LINKS_PER_MEDIA} links, the most that can be linked.
        </p>
      )}
      <p role="status" className="sr-only">
        {said}
      </p>
    </>
  )
}

/** Those of one kind already linked, each with a button to unlink it. */
function LinkedGroup({
  heading,
  first,
  ids,
  nameOf,
  onUnlink,
  children,
}: {
  heading: string
  /** One that can't be unlinked. */
  first?: string | undefined
  ids: readonly string[]
  nameOf: (id: string) => string
  onUnlink: (id: string) => void
  /** The box to link another. */
  children: ReactNode
}) {
  const headingId = useId()
  const ref = useRef<HTMLParagraphElement>(null)
  return (
    <div className="flex flex-col gap-2">
      <p ref={ref} id={headingId} tabIndex={-1} className={`${LABEL} focus:outline-none`}>
        {heading}
      </p>
      {(first !== undefined || ids.length > 0) && (
        <ul aria-labelledby={headingId} className="flex flex-col gap-2">
          {first !== undefined && <li className="text-ink">{first}</li>}
          {ids.map((id) => (
            <li key={id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-ink">
              {nameOf(id)}
              <button
                type="button"
                aria-label={`Unlink ${nameOf(id)}`}
                onClick={() => {
                  onUnlink(id)
                  ref.current?.focus()
                }}
                className={SMALL_BUTTON}
              >
                Unlink
              </button>
            </li>
          ))}
        </ul>
      )}
      {children}
    </div>
  )
}
