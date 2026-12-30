import { hasAtLeastRole, type Person } from '@dendrogeny/domain'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router'
import { useId, useState, type ReactNode } from 'react'
import { ApiError } from '../api.ts'
import { Loading } from '../brand/Loading.tsx'
import { LoadError, PageHeading, usePageTitle } from '../shell/page.tsx'
import { graphKey } from '../shell/queries.ts'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { CARD, LINK } from '../ui.tsx'
import { isConflict, saveFailure } from './failures.ts'
import { fullName, nameLabel, timeline } from './person-details.ts'
import { overLatest, personFormFromRecord, type PersonContent } from './person-form.ts'
import { PersonForm } from './PersonForm.tsx'

const route = getRouteApi('/_app/trees/$treeId/people/$personId/edit')

const CHANGED =
  'Someone else changed this person while you were editing. Your changes are still in the form. Check the latest version below, then save again to replace it.'
const DELETED =
  "Someone else deleted this person while you were editing, so your changes can't be saved."

/**
 * Editing a person (#90): the shared form, filled from their whole record. Saving sends one
 * update at the version the form started from; if someone else saved first, their latest
 * version is shown and saving again replaces it.
 */
export function EditPersonPage() {
  const { personId } = route.useParams()
  const { tree, graph } = useTree()
  const person = graph.people.find((candidate) => candidate.id === personId)
  usePageTitle(person ? 'Edit a person' : 'Person not found')
  const { treeId } = tree

  if (!person) {
    return (
      <>
        <PageHeading>Person not found</PageHeading>
        <p className="text-quiet">No one in this tree has this address.</p>
        <Link to="/trees/$treeId" params={{ treeId }} className={`self-start ${LINK}`}>
          Back to the tree
        </Link>
      </>
    )
  }

  const theirPage = (label: string) => (
    <Link
      to="/trees/$treeId/people/$personId"
      params={{ treeId, personId }}
      className={`self-start ${LINK}`}
    >
      {label}
    </Link>
  )

  if (!hasAtLeastRole(tree.role, 'editor')) {
    return (
      <>
        <PageHeading>Edit a person</PageHeading>
        <p className="text-quiet">Only editors and owners can edit people in this tree.</p>
        {theirPage('Back to their page')}
      </>
    )
  }

  return (
    <>
      <PageHeading>Edit {person.name || 'a person with no name recorded'}</PageHeading>
      <LoadRecord key={personId} personId={personId} cancel={theirPage('Cancel')} />
    </>
  )
}

/** Loads the whole record once: a later change to the tree mustn't reset the form. */
function LoadRecord({ personId, cancel }: { personId: string; cancel: ReactNode }) {
  const { api } = useServices()
  const { user } = useSession()
  const { tree } = useTree()
  const record = useQuery({
    queryKey: ['person-edit', tree.treeId, personId],
    queryFn: () => api.fetchPerson(user.accessToken, tree.treeId, personId),
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
  })
  if (record.isError) {
    return (
      <LoadError
        error={record.error}
        what="this person"
        onRetry={() => {
          void record.refetch()
        }}
      />
    )
  }
  if (!record.data) return <Loading>Loading…</Loading>
  return <EditForm record={record.data} cancel={cancel} />
}

function EditForm({ record, cancel }: { record: Person; cancel: ReactNode }) {
  const { api } = useServices()
  const { user } = useSession()
  const { tree } = useTree()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const { treeId } = tree
  const personId = record.id
  const [initial] = useState(() => personFormFromRecord(record))
  /** Someone else's version, once saving has found it. */
  const [latest, setLatest] = useState<Person>()
  const [deleted, setDeleted] = useState(false)
  const [failure, setFailure] = useState<string>()

  const onConflict = async () => {
    try {
      setLatest(await api.fetchPerson(user.accessToken, treeId, personId))
      setFailure(CHANGED)
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        setDeleted(true)
        setFailure(DELETED)
      } else {
        setFailure("We couldn't save this person. Please try again.")
      }
    }
  }

  const save = useMutation({
    mutationFn: async (content: PersonContent) => {
      const replacing = latest ?? record
      await api.saveChanges(user.accessToken, treeId, [
        {
          action: 'update',
          type: 'person',
          version: replacing.version,
          record: latest ? overLatest(latest, content) : content,
        },
      ])
      await queryClient.refetchQueries({ queryKey: graphKey(treeId) })
    },
    onMutate: () => {
      setFailure(undefined)
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['person', treeId, personId] })
      await navigate({
        to: '/trees/$treeId/people/$personId',
        params: { treeId, personId },
        state: { savedPersonId: personId },
      })
    },
    onError: (error) => {
      if (isConflict(error)) {
        void onConflict()
        return
      }
      setFailure(
        saveFailure(error, {
          forbidden: 'You can no longer edit people in this tree.',
          otherwise: "We couldn't save this person. Please try again.",
        }),
      )
    },
  })

  return (
    <PersonForm
      personId={personId}
      initial={initial}
      base={record}
      saving={save.isPending}
      locked={deleted}
      failure={failure}
      notice={latest && !deleted && <LatestVersion person={latest} />}
      onSave={(content) => {
        save.mutate(content)
      }}
      cancel={
        deleted ? (
          <Link to="/trees/$treeId" params={{ treeId }} className={`self-start ${LINK}`}>
            Back to the tree
          </Link>
        ) : (
          cancel
        )
      }
    />
  )
}

/** Someone else's version, in brief: names, events and notes. */
function LatestVersion({ person }: { person: Person }) {
  const headingId = useId()
  const events = timeline(person, [])
  return (
    <section aria-labelledby={headingId} className={CARD}>
      <h2 id={headingId} className="text-lg font-semibold text-ink">
        The latest version
      </h2>
      <ul className="flex flex-col gap-1">
        {person.names.map((name, index) => {
          const label = nameLabel(name.type)
          return (
            <li key={index} className="text-ink">
              <span>{fullName(name)}</span>
              {label !== undefined && <span className="text-quiet"> ({label})</span>}
            </li>
          )
        })}
      </ul>
      {events.length > 0 && (
        <ul className="flex flex-col gap-1">
          {events.map((event, index) => (
            <li key={index} className="text-ink">
              {[event.title, [event.date, event.place].filter(Boolean).join(', ')]
                .filter(Boolean)
                .join(': ')}
            </li>
          ))}
        </ul>
      )}
      {(person.notes ?? []).map((note, index) => (
        <p key={index} className="whitespace-pre-line text-ink">
          {note}
        </p>
      ))}
    </section>
  )
}
