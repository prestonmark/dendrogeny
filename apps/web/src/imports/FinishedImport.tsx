import type { ImportConflictFact, ImportJobReport, ImportMerge } from '@dendrogeny/domain'
import { Link } from '@tanstack/react-router'
import { useId, useState } from 'react'
import { CountTable, ImportReport } from '../manage/ImportReport.tsx'
import { NO_NAME } from '../people/relative-words.ts'
import { useTree } from '../trees/tree-context.tsx'
import { Button, LINK } from '../ui.tsx'

/** How many people whose facts differed show at first, and how many more each time. */
const PAGE_SIZE = 20

const FACTS: Record<ImportConflictFact, string> = {
  sex: 'sex',
  birth: 'birth',
  death: 'death',
  parents: 'parents',
}

/** What a merged import did, and who to look at after it (#203). */
export function FinishedImport({
  report: { merge, ...report },
}: {
  report: ImportJobReport & { merge?: ImportMerge | undefined }
}) {
  const { tree } = useTree()
  const id = useId()
  return (
    <>
      {merge && (
        <>
          <CountTable
            caption="What changed in the tree"
            rows={[
              ['People merged', merge.matched],
              ['New people', merge.added.people],
              ['People changed', merge.changed.people],
              ['New families', merge.added.families],
              ['Families changed', merge.changed.families],
              ['New sources', merge.added.sources],
              ['Sources changed', merge.changed.sources],
            ]}
          />
          {merge.conflictCount > 0 && <Differed merge={merge} />}
        </>
      )}
      <Link to="/trees/$treeId" params={{ treeId: tree.treeId }} className={`self-start ${LINK}`}>
        Go to the tree
      </Link>
      <section aria-labelledby={id} className="flex flex-col gap-3">
        <h2 id={id} className="text-lg font-semibold text-ink">
          What was in the file
        </h2>
        <ImportReport report={report} />
      </section>
    </>
  )
}

/** The people whose facts differed, to check and put right on their own pages. */
function Differed({ merge: { conflicts, conflictCount } }: { merge: ImportMerge }) {
  const { tree, graph } = useTree()
  const id = useId()
  const [shown, setShown] = useState(PAGE_SIZE)
  const facts = new Map<string, string[]>()
  for (const { personId, fact } of conflicts) {
    facts.set(personId, [...(facts.get(personId) ?? []), FACTS[fact]])
  }
  const people = [...facts]
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} className="text-lg font-semibold text-ink">
        Facts that differed
      </h2>
      <p className="text-quiet">
        The tree&apos;s own were kept. If the file was right, change them on the person&apos;s page.
        Someone with other parents in the file may have both sets now.
        {conflictCount > conflicts.length &&
          ` Only the first ${conflicts.length.toLocaleString('en-US')} of ${conflictCount.toLocaleString('en-US')} are listed.`}
      </p>
      <ul className="flex flex-col gap-2 text-ink">
        {people.slice(0, shown).map(([personId, differed]) => (
          <li key={personId}>
            <Link
              to="/trees/$treeId/people/$personId"
              params={{ treeId: tree.treeId, personId }}
              className={LINK}
            >
              {graph.people.find((person) => person.id === personId)?.name || NO_NAME}
            </Link>
            : {differed.join(', ')}
          </li>
        ))}
      </ul>
      {people.length > shown && (
        <Button
          variant="secondary"
          onClick={() => {
            setShown(shown + PAGE_SIZE)
          }}
        >
          Show more
        </Button>
      )}
    </section>
  )
}
