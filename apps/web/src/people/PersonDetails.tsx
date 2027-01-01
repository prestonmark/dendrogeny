import {
  hasAtLeastRole,
  type Family,
  type Person,
  type RelativeKind,
  type Source,
  type TreeGraphPerson,
} from '@dendrogeny/domain'
import { useQueries, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useId, useMemo, type ReactNode } from 'react'
import { Loading } from '../brand/Loading.tsx'
import { AcornMark } from '../brand/Marks.tsx'
import { WithMainPhoto } from '../photos/MainPhoto.tsx'
import { LinkedMedia } from '../photos/MediaList.tsx'
import { PersonPhotos } from '../photos/PersonPhotos.tsx'
import { LoadError } from '../shell/page.tsx'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { LINK } from '../ui.tsx'
import { familyLinks, type Relative } from './family-links.ts'
import {
  citedSources,
  facts,
  fullName,
  marriageYear,
  nameLabel,
  timeline,
  type CitedSource,
  type TimelineItem,
} from './person-details.ts'
import { PersonLink } from './PersonLink.tsx'
import { Section } from './Section.tsx'

/*
 * The person page's sections (#86). Family links come from the graph, so they show at once;
 * the rest comes from the full records: the person, the families they're a partner in (for
 * marriages and divorces) and the sources they cite. Each is cached under the tree's version,
 * so a change to the tree fetches them again.
 */

function SubHeading({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <h3 id={id} className="font-semibold text-ink">
      {children}
    </h3>
  )
}

function Notes({ notes }: { notes: readonly string[] }) {
  return notes.map((note, index) => (
    <p key={index} className="whitespace-pre-line text-ink">
      {note}
    </p>
  ))
}

function RelativeItem({ relative }: { relative: Relative }) {
  return (
    <li className="flex flex-col">
      <WithMainPhoto personId={relative.personId}>
        <span className="text-sm text-quiet">{relative.label}</span>
        <PersonLink personId={relative.personId} />
      </WithMainPhoto>
    </li>
  )
}

const LIST = 'grid gap-3 sm:grid-cols-2'

/** A link to add a relative, with the acorn beside its words (#175, #178). */
function AddLink({
  personId,
  kind,
  familyId,
  children,
}: {
  personId: string
  kind: RelativeKind
  familyId?: string
  children: ReactNode
}) {
  const { tree } = useTree()
  return (
    <Link
      to="/trees/$treeId/people/new"
      params={{ treeId: tree.treeId }}
      search={{ of: personId, as: kind, ...(familyId !== undefined && { family: familyId }) }}
      className={`inline-flex min-h-11 items-center gap-2 self-start ${LINK}`}
    >
      <AcornMark size={18} className="shrink-0" />
      {children}
    </Link>
  )
}

/** One part of the Family section, such as Parents, with its heading. */
function FamilyPart({
  title,
  headingId,
  children,
}: {
  title: string
  headingId: string
  children: ReactNode
}) {
  return (
    <div data-family-part className="flex flex-col gap-2">
      <SubHeading id={headingId}>{title}</SubHeading>
      {children}
    </div>
  )
}

/**
 * Parents, each partner with their children beneath them, and siblings (#86, #175). Editors
 * and owners add a relative right where they would appear, so every part shows for them,
 * even with no one in it yet. A marriage year shows once the family records have loaded, and
 * so do a family's photos and documents (#242).
 */
function FamilySection({
  personId,
  records,
}: {
  personId: string
  /** The person's partner families, once loaded, for the years they married. */
  records: readonly Family[] | undefined
}) {
  const { tree, graph } = useTree()
  const links = useMemo(() => familyLinks(graph, personId), [graph, personId])
  const married = useMemo(
    () => new Map((records ?? []).map((family) => [family.id, marriageYear(family)])),
    [records],
  )
  const mediaOf = useMemo(
    () => new Map((records ?? []).map((family) => [family.id, family.media])),
    [records],
  )
  const parentsId = useId()
  const partnersId = useId()
  const siblingsId = useId()
  const canAdd = hasAtLeastRole(tree.role, 'editor')
  const nameOf = (id: string) => graph.people.find((person) => person.id === id)?.name
  const none =
    links.parents.length === 0 && links.families.length === 0 && links.siblings.length === 0

  return (
    <Section title="Family">
      {none && !canAdd && <p className="text-quiet">No family recorded.</p>}
      {(links.parents.length > 0 || canAdd) && (
        <FamilyPart title="Parents" headingId={parentsId}>
          {links.parents.length > 0 && (
            <ul aria-labelledby={parentsId} className={LIST}>
              {links.parents.map((relative) => (
                <RelativeItem key={relative.personId} relative={relative} />
              ))}
            </ul>
          )}
          {canAdd && (
            <AddLink personId={personId} kind="parent">
              Add a parent
            </AddLink>
          )}
        </FamilyPart>
      )}
      {(links.families.length > 0 || canAdd) && (
        <FamilyPart title="Partners and children" headingId={partnersId}>
          {links.families.length > 0 && (
            <ul aria-labelledby={partnersId} className="flex flex-col gap-4">
              {links.families.map(({ familyId, partner, children }) => {
                const year = married.get(familyId)
                const partnerName = partner && nameOf(partner.personId)
                return (
                  <li key={familyId} data-partner className="flex flex-col gap-2">
                    {partner ? (
                      <p className="flex flex-col">
                        <WithMainPhoto personId={partner.personId}>
                          <span className="text-sm text-quiet">
                            {partner.label}
                            {year !== undefined && `, married ${year}`}
                          </span>
                          <PersonLink personId={partner.personId} />
                        </WithMainPhoto>
                      </p>
                    ) : (
                      <p className="text-quiet">Partner not recorded</p>
                    )}
                    <LinkedMedia
                      label={
                        partner
                          ? `Photos and documents with ${partnerName || 'this partner'}`
                          : 'Photos and documents of this family'
                      }
                      mediaIds={mediaOf.get(familyId)}
                      search={{ person: personId, family: familyId }}
                    />
                    {(children.length > 0 || canAdd) && (
                      <div className="ml-2 flex flex-col gap-2 border-l-2 border-line pl-4">
                        {children.length > 0 && (
                          <ul
                            aria-label={
                              partner
                                ? `Children with ${partnerName || 'this partner'}`
                                : 'Children'
                            }
                            className="flex flex-col gap-3"
                          >
                            {children.map((child) => (
                              <RelativeItem key={child.personId} relative={child} />
                            ))}
                          </ul>
                        )}
                        {canAdd && (
                          <AddLink personId={personId} kind="child" familyId={familyId}>
                            {partner
                              ? `Add a child with ${partnerName || 'this partner'}`
                              : 'Add a child to this family'}
                          </AddLink>
                        )}
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
          {canAdd && (
            <>
              <AddLink personId={personId} kind="partner">
                Add a partner
              </AddLink>
              <AddLink personId={personId} kind="child">
                {links.families.length > 0 ? 'Add a child with someone else' : 'Add a child'}
              </AddLink>
            </>
          )}
        </FamilyPart>
      )}
      {(links.siblings.length > 0 || canAdd) && (
        <FamilyPart title="Siblings" headingId={siblingsId}>
          {links.siblings.length > 0 && (
            <ul aria-labelledby={siblingsId} className={LIST}>
              {links.siblings.map((relative) => (
                <RelativeItem key={relative.personId} relative={relative} />
              ))}
            </ul>
          )}
          {canAdd && (
            <AddLink personId={personId} kind="sibling">
              Add a brother or sister
            </AddLink>
          )}
        </FamilyPart>
      )}
    </Section>
  )
}

function NamesSection({ record, shown }: { record: Person; shown: string }) {
  const [only] = record.names
  if (record.names.length === 0) return null
  if (record.names.length === 1 && only && !only.type && fullName(only) === shown) return null
  return (
    <Section title="Names">
      <ul className="flex flex-col gap-1">
        {record.names.map((name, index) => {
          const label = nameLabel(name.type)
          return (
            <li key={index} className="text-ink">
              {label !== undefined && <span className="text-quiet">{label}: </span>}
              {fullName(name)}
            </li>
          )
        })}
      </ul>
    </Section>
  )
}

/**
 * One event on the timeline (#177): its date in a narrow column on the left, or above it on a
 * phone, and the event beside it. The heading comes first in reading order, then the date, so
 * moving by headings lands on the event and reads its date next; the grid moves the date.
 */
function EventItem({ item }: { item: TimelineItem }) {
  const details = [
    item.place !== undefined && <p key="place">{item.place}</p>,
    item.partnerId !== undefined && (
      <p key="partner">
        With <PersonLink personId={item.partnerId} years={false} />
      </p>
    ),
    item.detail !== undefined && <p key="detail">{item.detail}</p>,
    item.cause !== undefined && <p key="cause">Cause: {item.cause}</p>,
    item.age !== undefined && (
      <p key="age" className="text-sm text-quiet">
        Age {item.age}
      </p>
    ),
  ].filter((line) => line !== false)
  const hasDetails = details.length > 0 || item.notes.length > 0
  return (
    <li className="grid sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-x-4">
      <h3 className="border-l-2 border-line pl-4 font-semibold text-ink sm:col-start-2 sm:row-start-1">
        {item.title}
      </h3>
      <p
        data-event-date
        className="order-first pb-1 text-sm font-semibold text-quiet sm:order-none sm:col-start-1 sm:row-span-2 sm:row-start-1 sm:pb-0 sm:pt-0.5 sm:text-right"
      >
        {item.date ?? 'Date not recorded'}
      </p>
      {hasDetails && (
        <div
          data-event-details
          className="flex flex-col gap-1 border-l-2 border-line pl-4 pt-1 text-ink sm:col-start-2 sm:row-start-2"
        >
          {details}
          <Notes notes={item.notes} />
        </div>
      )}
    </li>
  )
}

function TimelineSection({ items }: { items: readonly TimelineItem[] }) {
  return (
    <Section title="Life events">
      {items.length === 0 ? (
        <p className="text-quiet">No life events recorded.</p>
      ) : (
        <ul className="flex flex-col gap-4">
          {items.map((item, index) => (
            <EventItem key={index} item={item} />
          ))}
        </ul>
      )}
    </Section>
  )
}

function FactsSection({ items }: { items: readonly TimelineItem[] }) {
  if (items.length === 0) return null
  return (
    <Section title="Facts">
      <ul className="flex flex-col gap-2">
        {items.map((item, index) => (
          <li key={index} className="flex flex-col gap-1 text-ink">
            <p>
              <span className="text-quiet">{item.title}: </span>
              {item.detail}
            </p>
            {item.place !== undefined && <p>{item.place}</p>}
            <Notes notes={item.notes} />
          </li>
        ))}
      </ul>
    </Section>
  )
}

function SourceItem({
  personId,
  cited,
  source,
}: {
  personId: string
  cited: CitedSource
  source: SourceState
}) {
  const title =
    source.data?.title ?? (source.isPending ? 'Loading source…' : 'Source not available')
  const by = [source.data?.author, source.data?.publication].filter((part) => part !== undefined)
  return (
    <li className="flex flex-col gap-2 border-l-2 border-line pl-4">
      <SubHeading>{title}</SubHeading>
      {by.length > 0 && <p className="text-quiet">{by.join(', ')}</p>}
      <ul aria-label="Citations" className="flex flex-col gap-3">
        {cited.citations.map((citation, index) => (
          <li key={index} className="flex flex-col gap-1 text-ink">
            <p>
              <span className="text-quiet">Supports: </span>
              {citation.about}
            </p>
            {citation.page !== undefined && <p className="break-words">{citation.page}</p>}
            {citation.date !== undefined && <p>Recorded {citation.date}</p>}
            {citation.quality !== undefined && (
              <p>
                <span className="text-quiet">Quality: </span>
                {citation.quality}
              </p>
            )}
            {citation.text !== undefined && (
              <blockquote className="border-l-2 border-quiet pl-3 whitespace-pre-line italic">
                {citation.text}
              </blockquote>
            )}
            <Notes notes={citation.notes} />
          </li>
        ))}
      </ul>
      <LinkedMedia
        label={`Photos and documents of ${title}`}
        mediaIds={source.data?.media}
        search={{ person: personId, source: cited.sourceId }}
      />
    </li>
  )
}

interface SourceState {
  data: Source | undefined
  isPending: boolean
}

function SourcesSection({ personId, cited }: { personId: string; cited: readonly CitedSource[] }) {
  const { api } = useServices()
  const { user } = useSession()
  const { tree, graph } = useTree()
  const sources = useQueries({
    queries: cited.map(({ sourceId }) => ({
      queryKey: ['source', tree.treeId, sourceId, graph.treeVersion],
      queryFn: () => api.fetchSource(user.accessToken, tree.treeId, sourceId),
    })),
  })
  if (cited.length === 0) return null
  return (
    <Section title="Sources">
      <ul className="flex flex-col gap-4">
        {cited.map((each, index) => (
          <SourceItem
            key={each.sourceId}
            personId={personId}
            cited={each}
            source={sources[index] ?? { data: undefined, isPending: true }}
          />
        ))}
      </ul>
    </Section>
  )
}

/** The person's own record and their partner families, loaded together. */
function useRecords(personId: string) {
  const { api } = useServices()
  const { user } = useSession()
  const { tree, graph } = useTree()
  const { treeId } = tree
  const familyIds = useMemo(
    () => familyLinks(graph, personId).families.map((family) => family.familyId),
    [graph, personId],
  )
  const person = useQuery({
    queryKey: ['person', treeId, personId, graph.treeVersion],
    queryFn: () => api.fetchPerson(user.accessToken, treeId, personId),
  })
  const families = useQueries({
    queries: familyIds.map((familyId) => ({
      queryKey: ['family', treeId, familyId, graph.treeVersion],
      queryFn: () => api.fetchFamily(user.accessToken, treeId, familyId),
    })),
  })
  const failed = [person, ...families].find((query) => query.isError)
  const loaded = families.every((query) => query.isSuccess)
    ? families.map((query) => query.data)
    : undefined
  return {
    person: person.data,
    families: loaded,
    error: failed?.error,
    retry: () => {
      for (const query of [person, ...families]) if (query.isError) void query.refetch()
    },
  }
}

/** Everything below the buttons on a person's page. */
export function PersonDetails({ person }: { person: TreeGraphPerson }) {
  const records = useRecords(person.id)
  const record = records.person
  const families = records.families
  const details = useMemo(
    () =>
      record &&
      families && {
        timeline: timeline(record, families),
        facts: facts(record),
        sources: citedSources(record, families),
      },
    [record, families],
  )

  return (
    <>
      {details && record ? (
        <>
          <NamesSection record={record} shown={person.name} />
          <PersonPhotos
            personId={person.id}
            mediaIds={record.media ?? []}
            hasMainPhoto={record.mainPhoto !== undefined}
          />
          <TimelineSection items={details.timeline} />
          <FactsSection items={details.facts} />
        </>
      ) : records.error ? (
        <LoadError error={records.error} what="this person's details" onRetry={records.retry} />
      ) : (
        <Loading>Loading details…</Loading>
      )}
      <FamilySection personId={person.id} records={families} />
      {details && record && (
        <>
          {record.notes && record.notes.length > 0 && (
            <Section title="Notes">
              <Notes notes={record.notes} />
            </Section>
          )}
          <SourcesSection personId={person.id} cited={details.sources} />
        </>
      )}
    </>
  )
}
