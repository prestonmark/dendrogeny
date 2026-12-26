import type { TreeSummary } from '@dendrogeny/domain'
import type { ReactNode } from 'react'
import { useId } from 'react'
import type { Api } from '../api.ts'
import { ClearSection } from './ClearSection.tsx'
import { ExportSection } from './ExportSection.tsx'
import { ImportSection } from './ImportSection.tsx'

/** The address of a tree's page for its owner. */
export function managePath(treeId: string): string {
  return `/trees/${encodeURIComponent(treeId)}/manage`
}

/** The tree ID in a manage page's address, or undefined for any other address. */
export function treeIdFromManagePath(pathname: string): string | undefined {
  const match = /^\/trees\/([^/]+)\/manage$/.exec(pathname)
  if (!match?.[1]) return undefined
  try {
    return decodeURIComponent(match[1])
  } catch {
    return undefined
  }
}

export interface ManageTreeProps {
  api: Api
  accessToken: string
  tree: Pick<TreeSummary, 'treeId' | 'name'>
}

/** The owner's page for importing, exporting and clearing a tree (#65). */
export function ManageTree({ api, accessToken, tree }: ManageTreeProps) {
  const props = { api, accessToken, treeId: tree.treeId }
  return (
    <>
      <BackLink />
      <h2 className="text-2xl font-medium text-stone-900">{tree.name}</h2>
      <Section title="Import a GEDCOM file">
        <ImportSection {...props} />
      </Section>
      <Section title="Download a copy">
        <ExportSection {...props} />
      </Section>
      <Section title="Clear the tree">
        <ClearSection {...props} treeName={tree.name} />
      </Section>
    </>
  )
}

/** Shown instead of the page to anyone but the tree's owner. */
export function NotOwner() {
  return (
    <>
      <BackLink />
      <p className="text-stone-900">Only the tree&apos;s owner can import, export or clear it.</p>
    </>
  )
}

function BackLink() {
  return (
    <a href="/" className="text-stone-600 underline underline-offset-2 hover:text-stone-900">
      Back to your trees
    </a>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const headingId = useId()
  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-3 border-t border-stone-200 pt-4"
    >
      <h3 id={headingId} className="text-lg font-medium text-stone-900">
        {title}
      </h3>
      {children}
    </section>
  )
}
