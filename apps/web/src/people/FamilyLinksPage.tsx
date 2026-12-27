import {
  CHILD_RELATIONSHIPS,
  alreadyRelated,
  familyRemovedBy,
  hasAtLeastRole,
  linkOptions,
  linkProblem,
  linkRelativeChanges,
  RELATIVE_KINDS,
  setChildRelationship,
  unlinkChanges,
  type Change,
  type ChildRelationship,
  type Family,
  type RelativeKind,
  type RelativeOption,
  type TreeGraph,
  type TreeGraphFamily,
} from '@dendrogeny/domain'
import { useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { ApiError } from '../api.ts'
import { PersonField } from '../search/PersonField.tsx'
import { PageHeading, usePageTitle } from '../shell/page.tsx'
import { graphKey } from '../shell/queries.ts'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { Alert, Button, CARD, LINK, Status } from '../ui.tsx'
import { FamilyChanged, isConflict, saveFailure } from './failures.ts'
import { KIND_WORDS, listOf, NO_NAME, optionLabel } from './relative-words.ts'

const route = getRouteApi('/_app/trees/$treeId/people/$personId/family')

const KIND_LABELS: Record<RelativeKind, string> = {
  parent: 'Parent',
  partner: 'Partner',
  child: 'Child',
  sibling: 'Brother or sister',
}

const RELATIONSHIP_LABELS: Record<ChildRelationship, string> = {
  birth: 'birth child',
  adopted: 'adopted child',
  step: 'stepchild',
  foster: 'foster child',
  other: 'child in another way',
  unknown: 'child, not known how',
}

const CHANGED = 'Someone else changed this family just now. Check the links, then try again.'

/**
 * Where a message shows: 'link' by the link form, 'families' above the families, or a family's
 * ID in its card.
 */
type Where = string

interface Message {
  where: Where
  kind: 'status' | 'alert'
  text: string
}

const optionKey = (option: RelativeOption) =>
  option.familyId ?? `new:${option.partners.join(',')}:${option.children.join(',')}`

/**
 * A person's family links (#92): linking someone already in the tree, how each child relates
 * to each parent, and taking people out of families. Each action is one request, with the
 * family loaded fresh first, and the graph fetched again after.
 */
export function FamilyLinksPage() {
  const { personId } = route.useParams()
  const { tree, graph } = useTree()
  const person = graph.people.find((candidate) => candidate.id === personId)
  usePageTitle(person ? 'Family links' : 'Person not found')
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

  const back = (
    <Link
      to="/trees/$treeId/people/$personId"
      params={{ treeId, personId }}
      className={`self-start ${LINK}`}
    >
      Back to their page
    </Link>
  )

  if (!hasAtLeastRole(tree.role, 'editor')) {
    return (
      <>
        <PageHeading>Family links</PageHeading>
        <p className="text-quiet">Only editors and owners can change family links in this tree.</p>
        {back}
      </>
    )
  }

  return (
    <>
      <PageHeading>Family links for {person.name || 'a person with no name recorded'}</PageHeading>
      {back}
      <Links key={personId} personId={personId} graph={graph} />
    </>
  )
}

function Links({ personId, graph }: { personId: string; graph: TreeGraph }) {
  const { api } = useServices()
  const { user } = useSession()
  const { tree } = useTree()
  const queryClient = useQueryClient()
  const { treeId } = tree
  const [message, setMessage] = useState<Message>()
  const [busy, setBusy] = useState(false)
  const names = new Map(graph.people.map((person) => [person.id, person.name || NO_NAME]))
  const nameOf = (id: string) => names.get(id) ?? NO_NAME

  /** Loads a family fresh, or says it has gone. */
  const loadFamily = async (familyId: string): Promise<Family> => {
    try {
      return await api.fetchFamily(user.accessToken, treeId, familyId)
    } catch (error) {
      throw error instanceof ApiError && error.status === 404 ? new FamilyChanged() : error
    }
  }

  /**
   * Builds the changes, saves them, fetches the graph again and says so. Returns whether it
   * worked; a failure is shown where `where` says, or given to `onFailure`.
   */
  const run = async (
    build: () => Promise<Change[] | undefined>,
    done: { where: Where; text: string },
    onFailure: (text: string) => void,
  ): Promise<boolean> => {
    setBusy(true)
    setMessage(undefined)
    try {
      const changes = await build()
      if (!changes) throw new FamilyChanged()
      await api.saveChanges(user.accessToken, treeId, changes)
      await queryClient.refetchQueries({ queryKey: graphKey(treeId) })
      setMessage({ ...done, kind: 'status' })
      return true
    } catch (error) {
      if (error instanceof FamilyChanged || isConflict(error)) {
        onFailure(CHANGED)
        void queryClient.refetchQueries({ queryKey: graphKey(treeId) })
      } else {
        onFailure(
          saveFailure(error, {
            forbidden: 'You can no longer change family links in this tree.',
            otherwise: "We couldn't save that. Please try again.",
          }),
        )
      }
      return false
    } finally {
      setBusy(false)
    }
  }

  const failAt = (where: Where) => (text: string) => {
    setMessage({ where, kind: 'alert', text })
  }

  const messageAt = (where: Where) =>
    message?.where === where &&
    (message.kind === 'alert' ? <Alert>{message.text}</Alert> : <Status>{message.text}</Status>)

  const asChild = graph.families.filter((family) =>
    family.children.some((child) => child.personId === personId),
  )
  const asPartner = graph.families.filter((family) => family.partners.includes(personId))
  const [removing, setRemoving] = useState<{ familyId: string; personId: string }>()
  const removingFamily = graph.families.find((family) => family.id === removing?.familyId)

  return (
    <>
      <LinkSomeone
        personId={personId}
        graph={graph}
        busy={busy}
        message={messageAt('link')}
        onLink={(kind, option, otherId, newFamilyId) => {
          if (linkProblem(graph, kind, option, otherId)) {
            setMessage({
              where: 'link',
              kind: 'alert',
              text: `That would make ${nameOf(otherId)} their own ancestor, so they can't be linked that way.`,
            })
            return Promise.resolve(false)
          }
          return run(
            async () => {
              const family =
                option.familyId === undefined ? undefined : await loadFamily(option.familyId)
              return linkRelativeChanges(kind, option, otherId, {
                ...(family && { family }),
                newFamilyId,
              })
            },
            {
              where: 'link',
              text: `${nameOf(otherId)} is now linked as ${nameOf(personId)}'s ${KIND_WORDS[kind]}.`,
            },
            failAt('link'),
          )
        }}
      />

      <section aria-labelledby="families" className="flex flex-col gap-4">
        <h2 id="families" className="text-xl font-semibold text-ink">
          Their families
        </h2>
        {messageAt('families')}
        {asChild.length + asPartner.length === 0 && (
          <p className="text-quiet">They aren&apos;t in any family yet.</p>
        )}
        {[...asChild, ...asPartner].map((family) => (
          <FamilyCard
            // A family can be both, for bad data; each place has its own card.
            key={`${family.id}:${asChild.includes(family) ? 'child' : 'partner'}`}
            family={family}
            personId={personId}
            asChild={asChild.includes(family)}
            nameOf={nameOf}
            busy={busy}
            message={messageAt(family.id)}
            onSave={(pairs) =>
              run(
                async () => {
                  let current = await loadFamily(family.id)
                  let change: Change | undefined
                  for (const { childId, parentId, relationship } of pairs) {
                    ;[change] = setChildRelationship(current, childId, parentId, relationship) ?? []
                    if (change?.action !== 'update' || change.type !== 'family') return undefined
                    current = { ...change.record, version: current.version }
                  }
                  return change && [change]
                },
                { where: family.id, text: 'The relationships are saved.' },
                failAt(family.id),
              )
            }
            onRemove={(removed) => {
              setRemoving({ familyId: family.id, personId: removed })
            }}
          />
        ))}
      </section>

      {removing && removingFamily && (
        <RemoveDialog
          family={removingFamily}
          personId={removing.personId}
          nameOf={nameOf}
          busy={busy}
          onConfirm={(fail) =>
            run(
              async () => unlinkChanges(await loadFamily(removingFamily.id), removing.personId),
              {
                where: 'families',
                text: `${nameOf(removing.personId)} is no longer in that family.`,
              },
              fail,
            )
          }
          onClose={() => {
            setRemoving(undefined)
          }}
        />
      )}
    </>
  )
}

/** The form that links someone already in the tree. */
function LinkSomeone({
  personId,
  graph,
  busy,
  message,
  onLink,
}: {
  personId: string
  graph: TreeGraph
  busy: boolean
  message: ReactNode
  onLink: (
    kind: RelativeKind,
    option: RelativeOption,
    otherId: string,
    newFamilyId: string,
  ) => Promise<boolean>
}) {
  const headingId = useId()
  const whereId = useId()
  const [kind, setKind] = useState<RelativeKind>('parent')
  const [otherId, setOtherId] = useState<string>()
  const [chosen, setChosen] = useState<string>()
  // A new one after each link, so trying again can't start the same family twice.
  const [newFamilyId, setNewFamilyId] = useState(() => crypto.randomUUID())
  const name = (id: string) => graph.people.find((person) => person.id === id)?.name || NO_NAME

  const options = otherId === undefined ? [] : linkOptions(graph, personId, kind, otherId)
  const option = options.find((each) => optionKey(each) === chosen) ?? options[0]

  let note: string | undefined
  if (otherId === personId) note = `Choose someone other than ${name(personId)}.`
  else if (otherId !== undefined && alreadyRelated(graph, personId, kind, otherId)) {
    note = `${name(otherId)} is already ${name(personId)}'s ${KIND_WORDS[kind]}.`
  } else if (otherId !== undefined && options.length === 0) {
    note = `There's nowhere to link ${name(otherId)} that way.`
  }

  return (
    <section aria-labelledby={headingId} className={CARD}>
      <h2 id={headingId} className="text-xl font-semibold text-ink">
        Link someone already in the tree
      </h2>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 font-semibold text-ink">How they&apos;re related</legend>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          {RELATIVE_KINDS.map((each) => (
            <label key={each} className="flex min-h-11 items-center gap-2 text-ink">
              <input
                type="radio"
                name={`${headingId}-kind`}
                checked={kind === each}
                onChange={() => {
                  setKind(each)
                  setChosen(undefined)
                }}
                className="size-5 accent-accent"
              />
              {KIND_LABELS[each]}
            </label>
          ))}
        </div>
      </fieldset>
      <PersonField
        key={otherId ?? ''}
        graph={graph}
        label="Person"
        personId={otherId}
        onPick={(picked) => {
          setOtherId(picked)
          setChosen(undefined)
        }}
      />
      {note !== undefined && <p className="text-ink">{note}</p>}
      {options.length > 1 && option && otherId !== undefined && (
        <div role="radiogroup" aria-labelledby={whereId} className="flex flex-col gap-2">
          <p id={whereId} className="font-semibold text-ink">
            Where they go
          </p>
          {options.map((each) => (
            <label key={optionKey(each)} className="flex min-h-11 items-center gap-3 text-ink">
              <input
                type="radio"
                name={whereId}
                checked={optionKey(each) === optionKey(option)}
                onChange={() => {
                  setChosen(optionKey(each))
                }}
                className="size-5 shrink-0 accent-accent"
              />
              {optionLabel(graph, personId, kind, each)}
            </label>
          ))}
        </div>
      )}
      {message}
      <Button
        disabled={busy || !option || otherId === undefined}
        onClick={() => {
          if (!option || otherId === undefined) return
          void onLink(kind, option, otherId, newFamilyId).then((linked) => {
            if (!linked) return
            setOtherId(undefined)
            setChosen(undefined)
            setNewFamilyId(crypto.randomUUID())
          })
        }}
      >
        Link
      </Button>
    </section>
  )
}

/** One family the person is in, as a child or a partner. */
function FamilyCard({
  family,
  personId,
  asChild,
  nameOf,
  busy,
  message,
  onSave,
  onRemove,
}: {
  family: TreeGraphFamily
  personId: string
  asChild: boolean
  nameOf: (id: string) => string
  busy: boolean
  message: ReactNode
  onSave: (
    pairs: { childId: string; parentId: string; relationship: ChildRelationship }[],
  ) => Promise<boolean>
  onRemove: (personId: string) => void
}) {
  const headingId = useId()
  const others = family.partners.filter((partner) => partner !== personId)
  const heading = asChild
    ? family.partners.length > 0
      ? `Child of ${listOf(family.partners.map(nameOf))}`
      : 'Child, with no parents recorded'
    : others.length > 0
      ? `Partner of ${listOf(others.map(nameOf))}`
      : 'Parent, with no partner recorded'

  /** Each child and parent pair involving the person, with the relationship recorded. */
  const pairs = asChild
    ? family.partners.map((parentId) => ({ childId: personId, parentId }))
    : family.children.map((child) => ({ childId: child.personId, parentId: personId }))
  const recorded = (childId: string, parentId: string): ChildRelationship =>
    family.children.find((child) => child.personId === childId)?.relationships?.[parentId] ??
    'birth'
  const [drafts, setDrafts] = useState<Record<string, ChildRelationship>>({})
  const pairKey = (childId: string, parentId: string) => `${childId}:${parentId}`
  const changed = pairs.flatMap(({ childId, parentId }) => {
    const draft = drafts[pairKey(childId, parentId)]
    return draft !== undefined && draft !== recorded(childId, parentId)
      ? [{ childId, parentId, relationship: draft }]
      : []
  })

  return (
    <section aria-labelledby={headingId} className={CARD}>
      <h3 id={headingId} className="text-lg font-semibold text-ink">
        {heading}
      </h3>
      {pairs.length > 0 && (
        <div className="flex flex-col gap-3">
          {pairs.map(({ childId, parentId }) => {
            const selectId = `${headingId}-${childId}-${parentId}`
            return (
              <div key={pairKey(childId, parentId)} className="flex flex-col gap-1.5">
                <label htmlFor={selectId} className="text-ink">
                  {nameOf(childId)} is {nameOf(parentId)}&apos;s
                </label>
                <select
                  id={selectId}
                  value={drafts[pairKey(childId, parentId)] ?? recorded(childId, parentId)}
                  onChange={(event) => {
                    const value = CHILD_RELATIONSHIPS.find((each) => each === event.target.value)
                    if (value) setDrafts({ ...drafts, [pairKey(childId, parentId)]: value })
                  }}
                  className="min-h-11 w-full rounded-xl border border-quiet bg-surface px-3 py-2 text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus sm:w-80"
                >
                  {CHILD_RELATIONSHIPS.map((relationship) => (
                    <option key={relationship} value={relationship}>
                      {RELATIONSHIP_LABELS[relationship]}
                    </option>
                  ))}
                </select>
              </div>
            )
          })}
          <Button
            variant="secondary"
            disabled={busy || changed.length === 0}
            onClick={() => {
              void onSave(changed).then((saved) => {
                if (saved) setDrafts({})
              })
            }}
          >
            Save relationships
          </Button>
        </div>
      )}
      {message}
      <div className="flex flex-col gap-2 border-t border-line pt-3">
        <RemoveButton
          label={`Remove ${nameOf(personId)} from this family`}
          onClick={() => {
            onRemove(personId)
          }}
        />
        {!asChild &&
          family.children.map((child) => (
            <RemoveButton
              key={child.personId}
              label={`Remove ${nameOf(child.personId)} from this family`}
              onClick={() => {
                onRemove(child.personId)
              }}
            />
          ))}
      </div>
    </section>
  )
}

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="min-h-11 self-start rounded-sm text-left font-medium text-danger underline underline-offset-4 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
    >
      {label}
    </button>
  )
}

/** What taking someone out of a family changes, in sentences. */
function removalSentences(
  family: TreeGraphFamily,
  personId: string,
  nameOf: (id: string) => string,
): string[] {
  const name = nameOf(personId)
  const others = family.partners.filter((partner) => partner !== personId)
  const children = family.children
    .map((child) => child.personId)
    .filter((child) => child !== personId)
  const sentences: string[] = []
  if (family.partners.includes(personId)) {
    const partner = others.length > 0 ? `${listOf(others.map(nameOf))}'s partner` : undefined
    const parent = children.length > 0 ? `a parent of ${listOf(children.map(nameOf))}` : undefined
    const roles = [partner, parent].filter((role) => role !== undefined).join(', or ')
    if (roles !== '') sentences.push(`${name} will no longer be ${roles}.`)
  } else if (family.partners.length > 0) {
    sentences.push(`${name} will no longer be a child of ${listOf(family.partners.map(nameOf))}.`)
  } else if (children.length > 0) {
    sentences.push(`${name} will no longer be in a family with ${listOf(children.map(nameOf))}.`)
  }
  if (familyRemovedBy(family, personId)) {
    sentences.push('No one else would be linked by it, so the family is removed.')
  }
  return sentences
}

/** A native modal dialog (ADR 0010) confirming that someone leaves a family. */
function RemoveDialog({
  family,
  personId,
  nameOf,
  busy,
  onConfirm,
  onClose,
}: {
  family: TreeGraphFamily
  personId: string
  nameOf: (id: string) => string
  busy: boolean
  onConfirm: (fail: (text: string) => void) => Promise<boolean>
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const headingId = useId()
  const [failure, setFailure] = useState<string>()

  useEffect(() => {
    dialog.current?.showModal()
  }, [])

  return (
    <dialog
      ref={dialog}
      aria-labelledby={headingId}
      onClose={onClose}
      onCancel={(event) => {
        if (busy) event.preventDefault()
      }}
      className="fixed inset-0 m-auto h-fit max-h-[calc(100%-2rem)] w-[min(34rem,calc(100%-2rem))] overflow-y-auto rounded-2xl border border-line bg-surface p-6 text-ink shadow-xl backdrop:bg-page/80"
    >
      <div className="flex flex-col gap-4">
        <h2 id={headingId} className="text-xl font-semibold">
          Remove {nameOf(personId)} from this family?
        </h2>
        <ul className="flex list-disc flex-col gap-1 pl-6">
          {removalSentences(family, personId, nameOf).map((sentence) => (
            <li key={sentence}>{sentence}</li>
          ))}
        </ul>
        {failure !== undefined && <Alert>{failure}</Alert>}
        <div className="flex flex-col gap-3 sm:flex-row">
          <Button
            variant="danger"
            disabled={busy}
            onClick={() => {
              setFailure(undefined)
              void onConfirm(setFailure).then((removed) => {
                if (removed) dialog.current?.close()
              })
            }}
          >
            {busy ? 'Removing…' : 'Remove'}
          </Button>
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => {
              dialog.current?.close()
            }}
          >
            Cancel
          </Button>
        </div>
      </div>
    </dialog>
  )
}
