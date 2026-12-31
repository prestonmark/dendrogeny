import type { ApplyImportRequest, ImportProposal, MatchBand } from '@dendrogeny/domain'
import { z } from 'zod'

/**
 * What an owner has decided about a merged import's matches (#203, ADR 0014): for each of the
 * file's people answered for, the tree's person they are, or null for someone else. Whoever has
 * no answer is added as new, as is anyone answered null.
 */
export type Choices = Readonly<Record<string, string | null>>

type Match = ImportProposal['matches'][number]

/** One of the file's people, with everyone in the tree they may be, best first. */
export interface MatchedPerson {
  file: string
  matches: [Match, ...Match[]]
}

/**
 * The file's people who may be in the tree, by how sure their best match is. Those whose facts
 * differ come first, as they most need looking at, then the best matches.
 */
export function matchedPeople(matches: readonly Match[]): Record<MatchBand, MatchedPerson[]> {
  const people = new Map<string, MatchedPerson>()
  // They come best first, so a person's first is their best.
  for (const match of matches) {
    const person = people.get(match.file)
    if (person) person.matches.push(match)
    else people.set(match.file, { file: match.file, matches: [match] })
  }
  const groups: Record<MatchBand, MatchedPerson[]> = { sure: [], likely: [], possible: [] }
  for (const person of people.values()) groups[person.matches[0].band].push(person)
  const differs = ({ matches: [best] }: MatchedPerson) => (best.differs.length > 0 ? 0 : 1)
  for (const group of Object.values(groups)) {
    group.sort((a, b) => differs(a) - differs(b) || b.matches[0].score - a.matches[0].score)
  }
  return groups
}

/** The file's person each of the tree's people has been matched with. */
export function takenBy(choices: Choices): Map<string, string> {
  return new Map(
    Object.entries(choices).flatMap(([file, person]) => (person === null ? [] : [[person, file]])),
  )
}

/**
 * Accepts the best match of everyone given who has no answer. Nobody in the tree is matched
 * twice: the better match has them, and the other is left to answer.
 */
export function acceptAll(people: readonly MatchedPerson[], choices: Choices): Choices {
  const next: Record<string, string | null> = { ...choices }
  const taken = takenBy(choices)
  const best = people.map(({ matches }) => matches[0]).sort((a, b) => b.score - a.score)
  for (const { file, person } of best) {
    if (next[file] !== undefined || taken.has(person)) continue
    next[file] = person
    taken.set(person, file)
  }
  return next
}

/** Forgets the answers for the people given. */
export function clearAll(people: readonly MatchedPerson[], choices: Choices): Choices {
  const files = new Set(people.map(({ file }) => file))
  return Object.fromEntries(Object.entries(choices).filter(([file]) => !files.has(file)))
}

/** The matches accepted, as the API takes them. */
export function acceptedPairs(choices: Choices): ApplyImportRequest['accept'] {
  return Object.entries(choices).flatMap(([file, person]) =>
    person === null ? [] : [{ file, person }],
  )
}

/**
 * The answers that still stand once the file has been compared again: its people have the same
 * IDs each time, but may have other matches.
 */
export function stillProposed(choices: Choices, matches: readonly Match[]): Choices {
  const pairs = new Set(matches.flatMap(({ file, person }) => [file, `${file} ${person}`]))
  return Object.fromEntries(
    Object.entries(choices).filter(([file, person]) =>
      pairs.has(person === null ? file : `${file} ${person}`),
    ),
  )
}

// --- Keeping them in the browser ---

/**
 * A large file takes more than one sitting, and it's kept for a week, so the answers stay in
 * this browser until the import ends. They're record IDs only, which say nothing about anyone.
 */
const KEY = 'dendrogeny:import-choices'

const keptSchema = z.object({
  importId: z.string(),
  choices: z.record(z.string(), z.string().nullable()),
})

/** Storage can be full or turned off, and the page works without it. */
function quietly<T>(action: () => T): T | undefined {
  try {
    return action()
  } catch {
    return undefined
  }
}

/** What was decided about an import, or nothing yet. */
export function loadChoices(importId: string): Choices {
  const kept = quietly(() => keptSchema.parse(JSON.parse(localStorage.getItem(KEY) ?? 'null')))
  return kept?.importId === importId ? kept.choices : {}
}

/** Keeps what was decided about an import, in place of any other's: a tree has one at a time. */
export function saveChoices(importId: string, choices: Choices): void {
  quietly(() => {
    localStorage.setItem(KEY, JSON.stringify({ importId, choices }))
  })
}

export function forgetChoices(): void {
  quietly(() => {
    localStorage.removeItem(KEY)
  })
}
