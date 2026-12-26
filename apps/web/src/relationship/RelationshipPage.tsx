import { PageHeading, usePageTitle } from '../shell/page.tsx'

/** The relationship finder goes here (#88). */
export function RelationshipPage() {
  usePageTitle('Relationship')
  return (
    <>
      <PageHeading>How are we related?</PageHeading>
      <p className="text-quiet">Soon you&apos;ll be able to pick two people here.</p>
    </>
  )
}
