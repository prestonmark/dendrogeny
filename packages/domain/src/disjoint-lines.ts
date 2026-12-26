/**
 * Lines of descent from one ancestor down to several people, sharing no one but the ancestor:
 * the routes that make two people related through that ancestor. This is a minimum-cost flow
 * of one unit to each end, with each person able to carry one line, so the result is the
 * shortest set of lines that exists, not just the first one found.
 */

export interface Descent {
  personId: string
  adopted: boolean
}

export interface Line {
  /** From the ancestor down to the end, both included. */
  path: string[]
  /** Whether any link on the line is an adoption. */
  adopted: boolean
}

/** The cost of a generation. An adoption adds one, so birth lines win ties. */
const GENERATION = 1_000

/**
 * One line from `top` to each of `ends`, in the same order, or undefined when they can't all
 * be reached without sharing someone. Only people `allowed` are followed, and a line stops at
 * the first end it reaches.
 */
export function disjointLines(
  top: string,
  ends: readonly string[],
  children: (id: string) => Iterable<Descent>,
  allowed: (id: string) => boolean,
): Line[] | undefined {
  const endSet = new Set(ends)
  const index = new Map([[top, 0]])
  const people = [top]
  const links: [from: number, to: number, adopted: boolean][] = []
  for (let from = 0; from < people.length; from++) {
    const id = people[from] ?? ''
    if (from > 0 && endSet.has(id)) continue
    for (const { personId, adopted } of children(id)) {
      if (personId === top || !allowed(personId)) continue
      let to = index.get(personId)
      if (to === undefined) {
        to = people.length
        index.set(personId, to)
        people.push(personId)
      }
      links.push([from, to, adopted])
    }
  }

  // Each person is two nodes, in (2n) and out (2n + 1), joined by an edge that carries one line.
  const network = new Network(people.length * 2 + 1)
  const sink = people.length * 2
  for (let n = 1; n < people.length; n++) network.add(2 * n, 2 * n + 1, 0)
  for (const [from, to, adopted] of links) {
    network.add(2 * from + 1, 2 * to, GENERATION + (adopted ? 1 : 0))
  }
  for (const end of ends) {
    const n = index.get(end)
    if (n === undefined) return undefined
    network.add(2 * n + 1, sink, 0)
  }

  for (let unit = 0; unit < ends.length; unit++) {
    if (!network.augment(1, sink)) return undefined
  }

  const byEnd = new Map<string, Line>()
  for (const nodes of network.paths(1, sink)) {
    // Out nodes are odd; the sink is last.
    const path = nodes.filter((node) => node % 2 === 1).map((node) => people[(node - 1) / 2] ?? '')
    const adopted = network.adoptedOn(nodes)
    byEnd.set(path.at(-1) ?? '', { path, adopted })
  }
  const lines = ends.map((end) => byEnd.get(end))
  return lines.every((line) => line !== undefined) ? lines : undefined
}

/** A flow network with unit capacities. Edge e's reverse is e ^ 1. */
class Network {
  private readonly to: number[] = []
  private readonly capacity: number[] = []
  private readonly cost: number[] = []
  private readonly edges: number[][]

  constructor(size: number) {
    this.edges = Array.from({ length: size }, () => [])
  }

  add(from: number, to: number, cost: number): void {
    this.edges[from]?.push(this.to.length)
    this.to.push(to)
    this.capacity.push(1)
    this.cost.push(cost)
    this.edges[to]?.push(this.to.length)
    this.to.push(from)
    this.capacity.push(0)
    this.cost.push(-cost)
  }

  /** Sends one more unit along the cheapest route left; false when there is none. */
  augment(source: number, sink: number): boolean {
    const size = this.edges.length
    const distance = new Array<number>(size).fill(Infinity)
    const via = new Array<number>(size).fill(-1)
    const queued = new Array<boolean>(size).fill(false)
    distance[source] = 0
    const queue = [source]
    queued[source] = true
    for (let head = 0; head < queue.length; head++) {
      const node = queue[head] ?? 0
      queued[node] = false
      const base = distance[node] ?? Infinity
      for (const edge of this.edges[node] ?? []) {
        if ((this.capacity[edge] ?? 0) <= 0) continue
        const next = this.to[edge] ?? 0
        const reached = base + (this.cost[edge] ?? 0)
        if (reached >= (distance[next] ?? Infinity)) continue
        distance[next] = reached
        via[next] = edge
        if (!queued[next]) {
          queued[next] = true
          queue.push(next)
        }
      }
    }
    if (distance[sink] === Infinity) return false
    for (let node = sink; node !== source;) {
      const edge = via[node] ?? 0
      this.capacity[edge] = (this.capacity[edge] ?? 0) - 1
      this.capacity[edge ^ 1] = (this.capacity[edge ^ 1] ?? 0) + 1
      node = this.to[edge ^ 1] ?? source
    }
    return true
  }

  /** The routes the flow takes from source to sink, as nodes. */
  paths(source: number, sink: number): number[][] {
    const used = new Set<number>()
    const routes: number[][] = []
    for (;;) {
      const route = [source]
      for (let node = source; node !== sink;) {
        const edge = (this.edges[node] ?? []).find(
          (e) => e % 2 === 0 && !used.has(e) && (this.capacity[e ^ 1] ?? 0) > 0,
        )
        if (edge === undefined) return routes
        used.add(edge)
        node = this.to[edge] ?? sink
        route.push(node)
      }
      routes.push(route)
    }
  }

  /** Whether a route takes an adoption link. */
  adoptedOn(route: number[]): boolean {
    for (let n = 1; n < route.length; n++) {
      const from = route[n - 1] ?? 0
      const to = route[n] ?? 0
      const edge = (this.edges[from] ?? []).find((e) => e % 2 === 0 && this.to[e] === to)
      if (edge !== undefined && (this.cost[edge] ?? 0) % GENERATION !== 0) return true
    }
    return false
  }
}
