import type { TreeSummary } from '@dendrogeny/domain'
import type { ReactNode } from 'react'
import { useId } from 'react'
import type { Api } from '../api.ts'
import { PageHeading } from '../shell/page.tsx'
import { ClearSection } from './ClearSection.tsx'
import { ExportSection } from './ExportSection.tsx'
import { ImportSection } from './ImportSection.tsx'

export interface ManageTreeProps {
  api: Api
  accessToken: string
  tree: Pick<TreeSummary, 'treeId' | 'name'>
  /** Called when an import or a clear has changed the tree, so it can be loaded again. */
  onTreeChanged: () => void
}

/** The owner's sections for importing, exporting and clearing a tree (#65). */
export default function ManageTree({ api, accessToken, tree, onTreeChanged }: ManageTreeProps) {
  const props = { api, accessToken, treeId: tree.treeId }
  return (
    <>
      <PageHeading>Manage this tree</PageHeading>
      <Section title="Import a GEDCOM file">
        <ImportSection {...props} onTreeChanged={onTreeChanged} />
      </Section>
      <Section title="Download a copy">
        <ExportSection {...props} />
      </Section>
      <Section title="Clear the tree">
        <ClearSection {...props} treeName={tree.name} onTreeChanged={onTreeChanged} />
      </Section>
    </>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const headingId = useId()
  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-3 border-t border-stone-200 pt-4"
    >
      <h2 id={headingId} className="text-lg font-medium text-stone-900">
        {title}
      </h2>
      {children}
    </section>
  )
}
