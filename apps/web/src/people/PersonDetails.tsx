import type { Person, Source, TreeGraphPerson } from '@dendrogeny/domain'
import { useQueries, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useId, useMemo, type ReactNode } from 'react'
import { Loading } from '../brand/Loading.tsx'
import { LoadError } from '../shell/page.tsx'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { CARD, LINK } from '../ui.tsx'
import { familyLinks, type Relative } from './family-links.ts'
import { lifeYears } from './life-years.ts'
import {
  citedSources,
  facts,
  fullName,
  nameLabel,
  timeline,
  type CitedSource,
  type TimelineItem,
} from './person-details.ts'

/*
 * The person page's sections (#86). Family links come from the graph, so they show at once;
 * the rest comes from the full records: the person, the families they're a partner in (for
 * marriages and divorces) and the sources they cite. Each is cached under the tree's version,
 * so a change to the tree fetches them again.
 */

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className={CARD}>
      <h2 id={id} className="text-lg font-semibold text-ink">
        {title}
      </h2>
      {children}
    </section>
  )
}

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

/** A link to someone's page, by name, with their life years unless left out. */
function PersonLink({ personId, years = true }: { personId: string; years?: boolean }) {
  const { tree, graph } = useTree()
  const person = graph.people.find((candidate) => candidate.id === personId)
  const span = years && person ? lifeYears(person) : undefined
  return (
    <Link
      to="/trees/$treeId/people/$personId"
      params={{ treeId: tree.treeId, personId }}
      className={LINK}
    >
      {person?.name || 'No name recorded'}
      {span !== undefined && <span className="font-normal text-quiet">, {span}</span>}
    </Link>
  )
}

function RelativeItem({ relative }: { relative: Relative }) {
  return (
    <li className="flex flex-col">
      <span className="text-sm text-quiet">{relative.label}</span>
      <PersonLink personId={relative.personId} />
    </li>
  )
}

const LIST = 'grid gap-3 sm:grid-cols-2'

function RelativeList({ title, relatives }: { title: string; relatives: readonly Relative[] }) {
  const id = useId()
  if (relatives.length === 0) return null
  return (
    <div className="flex flex-col gap-2">
      <SubHeading id={id}>{title}</SubHeading>
      <ul aria-labelledby={id} className={LIST}>
        {relatives.map((relative) => (
          <RelativeItem key={relative.personId} relative={relative} />
        ))}
      </ul>
    </div>
  )
}

function FamilySection({ personId }: { personId: string }) {
  const { graph } = useTree()
  const links = useMemo(() => familyLinks(graph, personId), [graph, personId])
  const partnersId = useId()
  const none =
    links.parents.length === 0 && links.families.length === 0 && links.siblings.length === 0

  return (
    <Section title="Family">
      {none && <p className="text-quiet">No family recorded.</p>}
      <RelativeList title="Parents" relatives={links.parents} />
      {links.families.length > 0 && (
        <div className="flex flex-col gap-2">
          <SubHeading id={partnersId}>Partners and children</SubHeading>
          <ul aria-labelledby={partnersId} className="flex flex-col gap-4">
            {links.families.map(({ familyId, partner, children }) => (
              <li key={familyId} className="flex flex-col gap-2 border-l-2 border-line pl-4">
                {partner ? (
                  <p className="flex flex-col">
                    <span className="text-sm text-quiet">{partner.label}</span>
                    <PersonLink personId={partner.personId} />
                  </p>
                ) : (
                  <p className="text-quiet">Partner not recorded</p>
                )}
                {children.length > 0 && (
                  <ul aria-label="Children" className={LIST}>
                    {children.map((child) => (
                      <RelativeItem key={child.personId} relative={child} />
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      <RelativeList title="Siblings" relatives={links.siblings} />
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

function EventItem({ item }: { item: TimelineItem }) {
  const when = [item.date, item.place].filter((part) => part !== undefined).join(', ')
  return (
    <li className="flex flex-col gap-1 border-l-2 border-line pl-4">
      <SubHeading>{item.title}</SubHeading>
      {when !== '' && <p className="text-ink">{when}</p>}
      {item.partnerId !== undefined && (
        <p className="text-ink">
          With <PersonLink personId={item.partnerId} years={false} />
        </p>
      )}
      {item.detail !== undefined && <p className="text-ink">{item.detail}</p>}
      {item.cause !== undefined && <p className="text-ink">Cause: {item.cause}</p>}
      {item.age !== undefined && <p className="text-sm text-quiet">Age {item.age}</p>}
      <Notes notes={item.notes} />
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

function SourceItem({ cited, source }: { cited: CitedSource; source: SourceState }) {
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
    </li>
  )
}

interface SourceState {
  data: Source | undefined
  isPending: boolean
}

function SourcesSection({ cited }: { cited: readonly CitedSource[] }) {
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
          <TimelineSection items={details.timeline} />
          <FactsSection items={details.facts} />
        </>
      ) : records.error ? (
        <LoadError error={records.error} what="this person's details" onRetry={records.retry} />
      ) : (
        <Loading>Loading details…</Loading>
      )}
      <FamilySection personId={person.id} />
      {details && record && (
        <>
          {record.notes && record.notes.length > 0 && (
            <Section title="Notes">
              <Notes notes={record.notes} />
            </Section>
          )}
          <SourcesSection cited={details.sources} />
        </>
      )}
    </>
  )
}
