import type { GraphFamily, GraphPerson } from './graph.ts'

/** Test data: families generated to a pattern, for the edge cases and speed tests. */

export interface GeneratedFamily {
  people: GraphPerson[]
  families: GraphFamily[]
}

export const person = (id: string, sex: GraphPerson['sex'] = 'unknown'): GraphPerson => ({
  id,
  sex,
})

/** Numbers between 0 and 1 that are the same on every run. */
export function seeded(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648
    return state / 2_147_483_648
  }
}

/** P0 is the parent of P1, who is the parent of P2, and so on. */
export function chain(length: number): GeneratedFamily {
  const people = Array.from({ length }, (_, n) => person(`P${String(n)}`))
  const families = people.slice(1).map((child, n) => ({
    id: `F${String(n)}`,
    partners: [`P${String(n)}`],
    children: [{ personId: child.id }],
  }))
  return { people, families }
}

/**
 * Generations of a fixed size, each person paired at random with one of their generation and
 * each couple having two children, so later generations descend from earlier ones by many
 * paths. This is the worst case: everyone is related to everyone many times over.
 */
export function population(size: number, perGeneration: number): GeneratedFamily {
  const random = seeded(42)
  const people: GraphPerson[] = []
  const families: GraphFamily[] = []
  let generation = Array.from({ length: perGeneration }, (_, n) => person(`G0-${String(n)}`))
  people.push(...generation)
  for (let level = 1; people.length < size; level++) {
    const shuffled = [...generation].sort(() => random() - 0.5)
    const next: GraphPerson[] = []
    for (let n = 0; n + 1 < shuffled.length; n += 2) {
      const children = [0, 1].map((c) => person(`G${String(level)}-${String(n + c)}`))
      families.push({
        id: `F${String(level)}-${String(n)}`,
        partners: [shuffled[n]?.id ?? '', shuffled[n + 1]?.id ?? ''],
        children: children.map((child) => ({ personId: child.id })),
      })
      next.push(...children)
    }
    people.push(...next)
    generation = next
  }
  return { people, families }
}

/**
 * A tree shaped like a real one: forty founders whose descendants mostly marry people from
 * outside the tree, with the occasional marriage inside it, as between cousins. Each couple
 * has one to three children; some people stay single.
 */
export function realisticTree(size: number): GeneratedFamily {
  const random = seeded(7)
  const people: GraphPerson[] = []
  const families: GraphFamily[] = []
  const add = (): string => {
    const id = `P${String(people.length)}`
    people.push(person(id, random() < 0.5 ? 'male' : 'female'))
    return id
  }

  let generation = Array.from({ length: 40 }, add)
  while (people.length < size) {
    const single = shuffle(generation, random)
    const next: string[] = []
    for (let one = single.pop(); one !== undefined && people.length < size; one = single.pop()) {
      if (random() < 0.15) continue
      const other = random() < 0.03 ? single.pop() : undefined
      const children = Array.from({ length: 1 + Math.floor(random() * 3) }, add)
      families.push({
        id: `F${String(families.length)}`,
        partners: [one, other ?? add()],
        children: children.map((personId) => ({ personId })),
      })
      next.push(...children)
    }
    generation = next
  }
  return { people, families }
}

function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const shuffled = [...items]
  for (let n = shuffled.length - 1; n > 0; n--) {
    const pick = Math.floor(random() * (n + 1))
    const swap = shuffled[n] as T
    shuffled[n] = shuffled[pick] as T
    shuffled[pick] = swap
  }
  return shuffled
}
