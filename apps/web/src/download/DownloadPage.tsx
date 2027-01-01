import { PageHeading, usePageTitle } from '../shell/page.tsx'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { CARD } from '../ui.tsx'
import { ExportSection } from './ExportSection.tsx'

/**
 * Downloading the tree as a GEDCOM file, for every member (#193, ADR 0014). A page rather than
 * a menu action, so the wait, the link in case the download doesn't start, and the word about
 * sharing the file have somewhere to show.
 */
export function DownloadPage() {
  usePageTitle('Download')
  const { tree } = useTree()
  const { api } = useServices()
  const { user } = useSession()
  return (
    <>
      <PageHeading>Download as GEDCOM</PageHeading>
      <section aria-label="Download" className={CARD}>
        <p className="text-ink">
          A GEDCOM 5.5.1 file with everyone in the tree, for other genealogy programs or as a
          backup.
        </p>
        <p className="text-ink">
          It names the tree&apos;s photos and documents, with their titles, dates and places, but
          doesn&apos;t hold the files themselves. Keep your originals.
        </p>
        <p className="text-quiet">
          It holds living relatives&apos; names, dates and places, so share it only with people you
          trust, and don&apos;t upload it to public family tree sites.
        </p>
        <ExportSection api={api} accessToken={user.accessToken} treeId={tree.treeId} />
      </section>
    </>
  )
}
