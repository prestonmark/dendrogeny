import type { TreeSummary } from '@dendrogeny/domain'
import type { ReactNode } from 'react'
import { useId } from 'react'
import type { Api } from '../api.ts'
import { PageHeading } from '../shell/page.tsx'
import { CARD } from '../ui.tsx'
import { ClearSection } from './ClearSection.tsx'
import { DeleteSection } from './DeleteSection.tsx'
import { ImportIntoTree } from './ImportIntoTree.tsx'
import { RenameSection } from './RenameSection.tsx'

export interface ManageTreeProps {
  api: Api
  accessToken: string
  tree: Pick<TreeSummary, 'treeId' | 'name'>
  /** Whether the tree has people in it, so a file is reviewed before it's merged (#203). */
  hasPeople: boolean
  /** Called when an import or a clear has changed the tree, so it can be loaded again. */
  onTreeChanged: () => void
  /** Whether the owner owns another tree; the only one they own can't be deleted. */
  ownsAnotherTree: boolean
  /** Called once the tree has been deleted. */
  onTreeDeleted: () => void
  /** Called with the tree's new name once it's renamed. */
  onTreeRenamed: (name: string) => void
}

/**
 * The owner's sections for renaming (#120), importing, clearing (#65) and deleting (#109) a
 * tree. Every member downloads it from its own page (#193).
 */
export default function ManageTree({
  api,
  accessToken,
  tree,
  hasPeople,
  onTreeChanged,
  ownsAnotherTree,
  onTreeDeleted,
  onTreeRenamed,
}: ManageTreeProps) {
  const props = { api, accessToken, treeId: tree.treeId }
  return (
    <>
      <PageHeading>Manage this tree</PageHeading>
      <Section title="Tree name">
        <RenameSection {...props} treeName={tree.name} onRenamed={onTreeRenamed} />
      </Section>
      <Section title="Import a GEDCOM file">
        <ImportIntoTree {...props} hasPeople={hasPeople} onTreeChanged={onTreeChanged} />
      </Section>
      <Section title="Clear the tree">
        <ClearSection {...props} treeName={tree.name} onTreeChanged={onTreeChanged} />
      </Section>
      <Section title="Delete the tree">
        <DeleteSection
          {...props}
          treeName={tree.name}
          ownsAnotherTree={ownsAnotherTree}
          onDeleted={onTreeDeleted}
        />
      </Section>
    </>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const headingId = useId()
  return (
    <section aria-labelledby={headingId} className={CARD}>
      <h2 id={headingId} className="text-lg font-semibold text-ink">
        {title}
      </h2>
      {children}
    </section>
  )
}
