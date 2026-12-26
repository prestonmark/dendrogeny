import type { LifeEvent, TreeGraphPerson } from '@dendrogeny/domain'

const LONE: Record<LifeEvent['type'], string> = {
  birth: 'born',
  christening: 'christened',
  baptism: 'baptised',
  death: 'died',
  burial: 'buried',
  cremation: 'cremated',
}

/**
 * The line under a name: "about 1850 – 1921", "1848 – ?" when a death has no date, or a
 * lone event named by its kind, such as "baptised 1848". Undefined when nothing is dated.
 */
export function lifeYears(person: Pick<TreeGraphPerson, 'birth' | 'death'>): string | undefined {
  const { birth, death } = person
  if (birth?.date !== undefined) {
    if (death?.date !== undefined) return `${birth.date} – ${death.date}`
    if (death) return `${birth.date} – ?`
    return `${LONE[birth.type]} ${birth.date}`
  }
  if (death?.date !== undefined) return `${LONE[death.type]} ${death.date}`
  return undefined
}
