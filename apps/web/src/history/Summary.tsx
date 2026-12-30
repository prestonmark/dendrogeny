import { Link } from '@tanstack/react-router'
import { Fragment } from 'react'
import { LINK } from '../ui.tsx'
import type { SummaryPart } from './words.ts'

/** An entry's summary, each person in it a link to their page. */
export function Summary({ treeId, parts }: { treeId: string; parts: readonly SummaryPart[] }) {
  return (
    <>
      {parts.map((part, index) =>
        typeof part === 'string' ? (
          <Fragment key={index}>{part}</Fragment>
        ) : (
          <Link
            key={index}
            to="/trees/$treeId/people/$personId"
            params={{ treeId, personId: part.personId }}
            className={LINK}
          >
            {part.name}
          </Link>
        ),
      )}
    </>
  )
}
