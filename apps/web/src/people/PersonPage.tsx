import { getRouteApi, Link, useLocation } from '@tanstack/react-router'
import { MainPhoto } from '../photos/MainPhoto.tsx'
import { addedWords } from '../photos/words.ts'
import { PageHeading, usePageTitle } from '../shell/page.tsx'
import { LINK, Status } from '../ui.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { lifeYears } from './life-years.ts'
import { PersonActions } from './PersonActions.tsx'
import { PersonDetails } from './PersonDetails.tsx'

const route = getRouteApi('/_app/trees/$treeId/people/$personId')

/**
 * A person's page (#86): their name and life years from the graph at once, then their names,
 * timeline, facts, family, notes and sources. Raw GEDCOM is never shown.
 */
export function PersonPage() {
  const { personId } = route.useParams()
  const { tree, graph } = useTree()
  const person = graph.people.find((candidate) => candidate.id === personId)
  usePageTitle(person ? 'Person' : 'Person not found')
  const saved = useLocation({ select: (location) => location.state.savedPersonId })
  const added = useLocation({ select: (location) => location.state.addedPhotos })
  const deletedMedia = useLocation({ select: (location) => location.state.deletedMedia })
  const mainPhoto = useLocation({ select: (location) => location.state.mainPhoto })
  const merged = useLocation({ select: (location) => location.state.merged })

  if (!person) {
    return (
      <>
        <PageHeading>Person not found</PageHeading>
        <p className="text-quiet">No one in this tree has this address.</p>
        <Link
          to="/trees/$treeId"
          params={{ treeId: tree.treeId }}
          className="self-start text-accent underline underline-offset-4 hover:text-ink"
        >
          Back to the tree
        </Link>
      </>
    )
  }

  const years = lifeYears(person)
  return (
    <>
      <div className="flex items-center gap-4">
        {person.mainPhoto !== undefined && (
          <MainPhoto
            key={person.mainPhoto}
            fileId={person.mainPhoto}
            description={`Main photo of ${person.name || 'this person'}`}
            className="size-24 sm:size-32"
          />
        )}
        <div className="flex min-w-0 flex-col gap-1">
          <PageHeading>{person.name || 'No name recorded'}</PageHeading>
          {years !== undefined && <p className="text-lg text-quiet">{years}</p>}
        </div>
      </div>
      {saved === person.id && <Status>Your changes are saved.</Status>}
      {added?.personId === person.id && <Status>{addedWords(added)}</Status>}
      {mainPhoto?.personId === person.id && <Status>The main photo is {mainPhoto.change}.</Status>}
      {deletedMedia?.personId === person.id && (
        <div role="status" className="flex flex-col gap-1 text-ink">
          <p>The {deletedMedia.isPhoto ? 'photo' : 'document'} is deleted.</p>
          <p>
            <SeeChange treeId={tree.treeId} entryId={deletedMedia.entryId} />
          </p>
        </div>
      )}
      {merged?.personId === person.id && (
        <MergedNotice treeId={tree.treeId} entryId={merged.entryId} />
      )}
      {/* Keyed so that nothing, such as an undo, carries over to the next person. */}
      <PersonActions key={`actions-${person.id}`} personId={person.id} />
      <PersonDetails key={`details-${person.id}`} person={person} />
    </>
  )
}

const NOTICE_LINK = `inline-flex min-h-11 items-center ${LINK}`

/** To a change just made, which can be undone there, or to all of them if it isn't known. */
function SeeChange({ treeId, entryId }: { treeId: string; entryId: string | undefined }) {
  const words = 'See what changed, or undo it'
  return entryId === undefined ? (
    <Link to="/trees/$treeId/history" params={{ treeId }} className={NOTICE_LINK}>
      {words}
    </Link>
  ) : (
    <Link to="/trees/$treeId/history/$entryId" params={{ treeId, entryId }} className={NOTICE_LINK}>
      {words}
    </Link>
  )
}

/** After merging two people (#201): how to undo it, and back to any others. */
function MergedNotice({ treeId, entryId }: { treeId: string; entryId: string | undefined }) {
  return (
    <div role="status" className="flex flex-col gap-1 text-ink">
      <p>The two are now one person.</p>
      <p className="flex flex-wrap gap-x-6">
        <SeeChange treeId={treeId} entryId={entryId} />
        <Link to="/trees/$treeId/duplicates" params={{ treeId }} className={NOTICE_LINK}>
          Possible duplicates
        </Link>
      </p>
    </div>
  )
}
