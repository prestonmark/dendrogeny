import type { TreeGraphPerson } from '@dendrogeny/domain'
import { lifeYears } from './life-years.ts'

/**
 * A person as the tree view draws them (#84, #85): name and life years in a card. Content
 * only, so the tree view can wrap it in the link or button it needs.
 */
export function PersonBox({
  person,
  highlighted = false,
}: {
  person: Pick<TreeGraphPerson, 'name' | 'birth' | 'death'>
  /** The person the tree is centered on. */
  highlighted?: boolean
}) {
  const years = lifeYears(person)
  return (
    <span
      data-highlighted={highlighted ? 'true' : undefined}
      className={`flex min-h-16 flex-col justify-center gap-0.5 rounded-2xl border px-3 py-2.5 ${
        highlighted ? 'border-2 border-focus bg-highlight' : 'border-line bg-surface'
      }`}
    >
      <span className="font-semibold text-ink">{person.name || 'No name recorded'}</span>
      {years !== undefined && <span className="text-sm text-quiet">{years}</span>}
    </span>
  )
}
