import {
  matchFamilies,
  matchPeople,
  matchSources,
  permanentIds,
  type PersonMatch,
} from './duplicates.ts'
import {
  MAX_IMPORT_CONFLICTS,
  type ApplyImportRequest,
  type ImportConflictFact,
  type ImportMerge,
  type ImportProposal,
} from './imports.ts'
import {
  joinPeople,
  mergeConflicts,
  mergeFamilies,
  mergePeople,
  mergeSources,
  valueKey,
} from './merge.ts'
import type { Family, Person, RawGedcom, Source } from './records.ts'
import { toTreeGraph } from './tree-graph.ts'

/**
 * Importing a file into a tree that already has data (ADR 0014, #202): what to propose to the
 * owner, and what to write once they've decided. Pure, and the records given are never changed.
 * The tree's own details win, what the file adds is added, and facts that differ are listed.
 */

/** A tree's records, all of them. */
export interface TreeRecords {
  people: Person[]
  families: Family[]
  sources: Source[]
  /** Records kept raw, such as repositories, media and submitters. */
  raw: RawGedcom[]
}

/** A file's records, as `packages/gedcom` imports them. */
export interface ImportFile extends TreeRecords {
  /** The record IDs made up while reading it, for records with no permanent ID of their own. */
  madeIds: ReadonlySet<string>
}

/** The most matches proposed for one of the file's people. */
export const MATCHES_PER_PERSON = 5

// --- Proposing ---

/** Compares a file with a tree, for the owner to review. */
export function proposeImport(file: ImportFile, tree: TreeRecords): ImportProposal {
  const treePeople = new Map(tree.people.map((person) => [person.id, person]))
  const filePeople = new Map(file.people.map((person) => [person.id, person]))

  // Best first, so the first of each person's is their best.
  const taken = new Map<string, number>()
  const best: PersonMatch[] = []
  const matches: ImportProposal['matches'] = []
  for (const match of matchPeople(file, tree)) {
    const count = taken.get(match.a) ?? 0
    const [theirs, own] = [filePeople.get(match.a), treePeople.get(match.b)]
    if (count >= MATCHES_PER_PERSON || !theirs || !own) continue
    taken.set(match.a, count + 1)
    if (count === 0) best.push(match)
    matches.push({
      file: match.a,
      person: match.b,
      score: match.score,
      band: match.band,
      reasons: match.reasons,
      differs: mergeConflicts(own, theirs).map(({ fact }) => fact),
    })
  }

  const inBand = (band: PersonMatch['band']) => best.filter((each) => each.band === band).length
  const differing = new Set(
    matches
      .filter(({ differs }) => differs.length > 0)
      .map((each) => `${each.file} ${each.person}`),
  )
  const matchedSources = matchSources(file.sources, tree.sources).length
  const matched = { file: new Set<string>(), tree: new Set<string>() }
  for (const match of matches) {
    matched.file.add(match.file)
    matched.tree.add(match.person)
  }
  const { people, families } = toTreeGraph(0, file.people, file.families)
  return {
    counts: {
      people: {
        sure: inBand('sure'),
        likely: inBand('likely'),
        possible: inBand('possible'),
        new: file.people.length - best.length,
      },
      differing: best.filter(({ a, b }) => differing.has(`${a} ${b}`)).length,
      families: file.families.length,
      sources: { matched: matchedSources, new: file.sources.length - matchedSources },
    },
    matches,
    file: { people, families },
    details: {
      file: file.people.filter(({ id }) => matched.file.has(id)).map(withoutRaw),
      tree: tree.people.filter(({ id }) => matched.tree.has(id)).map(withoutRaw),
    },
  }
}

/** A copy without the raw GEDCOM kept anywhere in it. */
function withoutRaw<T>(value: T): T {
  if (Array.isArray(value)) return value.map(withoutRaw) as T
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, part]) =>
      key === 'raw' ? [] : [[key, withoutRaw(part)]],
    ),
  ) as T
}

// --- Applying ---

type Records = Pick<TreeRecords, 'people' | 'families' | 'sources'>

/** What applying a merged import writes. */
export interface ImportPlan {
  /** New records, at version 1. */
  creates: Records
  /** The tree's records with what the file adds, at the version each has now. */
  updates: Records
  /** Records to keep raw, after the tree's own. */
  raw: RawGedcom[]
  merge: ImportMerge
}

/**
 * Works out what to write for the matches accepted; everyone else in the file is new. Families
 * and sources match by the rules in duplicates.ts. Links are only added when they keep the tree
 * sound: one that would make someone their own ancestor is left out and listed.
 */
export function planImport({
  file,
  tree,
  accept,
  newId,
}: {
  file: ImportFile
  tree: TreeRecords
  accept: readonly ApplyImportRequest['accept'][number][]
  /** Makes an ID for a new record whose own the tree already has. */
  newId: () => string
}): ImportPlan {
  const conflicts: ImportMerge['conflicts'] = []
  const listed = new Set<string>()
  const report = (personId: string, fact: ImportConflictFact) => {
    const key = `${personId} ${fact}`
    if (!listed.has(key)) conflicts.push({ personId, fact })
    listed.add(key)
  }

  const sourceMatches = new Map(
    matchSources(file.sources, tree.sources).map(({ a, b }) => [a, b] as const),
  )
  const people = idsFor(
    file.people,
    tree.people,
    new Map(accept.map((pair) => [pair.file, pair.person])),
    newId,
  )
  const sources = idsFor(file.sources, tree.sources, sourceMatches, newId)

  // Families in terms of the people they'll have, before anything else in them is translated.
  const placed = file.families.map((family) => withPeople(family, people.ids))
  const families = idsFor(
    file.families,
    tree.families,
    familyMatches(file.families, placed, tree.families, people.matched),
    newId,
  )

  const links = new GedcomIds(file, tree, { people, families, sources })
  const translate = <T>(value: T): T => translated(value, sources.ids, links)
  const madeUp = file.madeIds

  // People.
  const peoplePlan = joinAll(
    file.people,
    tree.people,
    people,
    links,
    (own, theirs) => {
      for (const { fact } of mergeConflicts(own, theirs)) report(own.id, fact)
      const addition = translate(theirs)
      const known = permanentIds(own).includes(theirs.id.replaceAll('-', '').toLowerCase())
      // An ID made up for this import means nothing to anyone else.
      return known || madeUp.has(theirs.id) ? joinPeople(own, addition) : mergePeople(own, addition)
    },
    translate,
  )

  // Families, as they'd be with every link the file gives, then without those that can't stand.
  const familyPlan = joinAll(
    placed,
    tree.families,
    families,
    links,
    (own, theirs) => mergeFamilies(own, translate(theirs)),
    translate,
  )
  const sound = withoutLoops(tree.families, familyPlan, (personId) => {
    report(personId, 'parents')
  })
  reportOtherParents(tree, sound, (personId) => {
    report(personId, 'parents')
  })

  const sourcePlan = joinAll(
    file.sources,
    tree.sources,
    sources,
    links,
    (own, theirs) => mergeSources(own, translate(theirs)),
    translate,
  )

  const counted = (from: Records) => ({
    people: from.people.length,
    families: from.families.length,
    sources: from.sources.length,
  })
  const creates = {
    people: peoplePlan.creates,
    families: sound.creates,
    sources: sourcePlan.creates,
  }
  const updates = {
    people: peoplePlan.updates,
    families: sound.updates,
    sources: sourcePlan.updates,
  }
  return {
    creates,
    updates,
    raw: links.newRaw(),
    merge: {
      matched: accept.length,
      added: counted(creates),
      changed: counted(updates),
      conflicts: conflicts.slice(0, MAX_IMPORT_CONFLICTS),
      conflictCount: conflicts.length,
    },
  }
}

// --- Record IDs ---

interface Identified {
  id: string
  gedcomId?: string | undefined
  raw?: RawGedcom[] | undefined
}

interface Ids {
  /** The file's record IDs, and what each will be in the tree. */
  ids: ReadonlyMap<string, string>
  /** Only those of records the tree has. */
  matched: ReadonlyMap<string, string>
}

/** Every record's ID in the tree: its match's, its own, or a new one if the tree has its own. */
function idsFor(
  file: readonly Identified[],
  tree: readonly Identified[],
  matched: ReadonlyMap<string, string>,
  newId: () => string,
): Ids {
  const known = new Set(tree.flatMap(permanentIds))
  const ids = new Map<string, string>()
  for (const { id } of file) {
    const own = known.has(id.replaceAll('-', '').toLowerCase()) ? undefined : id
    ids.set(id, matched.get(id) ?? own ?? newId())
  }
  return { ids, matched }
}

/** One kind of the file's records joined to the tree's, or made new. */
function joinAll<T extends Identified & { version: number }>(
  file: readonly T[],
  tree: readonly T[],
  { ids, matched }: Ids,
  links: GedcomIds,
  join: (own: T, theirs: T) => T,
  translate: (record: T) => T,
): { creates: T[]; updates: T[] } {
  const stored = new Map(tree.map((record) => [record.id, record]))
  const changed = new Map<string, T>()
  const creates: T[] = []
  for (const record of file) {
    const id = ids.get(record.id) ?? record.id
    const own = matched.has(record.id) ? (changed.get(id) ?? stored.get(id)) : undefined
    const { gedcomId: was, ...rest } = record
    const gedcomId = links.of(was, id)
    if (own) {
      const joined = join(own, record)
      changed.set(
        id,
        own.gedcomId === undefined && links.isUsed(was) ? { ...joined, gedcomId } : joined,
      )
    } else {
      creates.push({
        ...translate(rest as T),
        id,
        ...(gedcomId !== undefined && { gedcomId }),
        version: 1,
      })
    }
  }
  const updates = [...changed.values()].filter(
    (record) => valueKey(record) !== valueKey(stored.get(record.id)),
  )
  return { creates, updates }
}

// --- Families ---

/** The family with its people under the IDs they'll have. */
function withPeople(family: Family, ids: ReadonlyMap<string, string>): Family {
  const to = (id: string) => ids.get(id) ?? id
  return {
    ...family,
    partners: family.partners.map(to),
    children: family.children.map((child) => ({
      ...child,
      personId: to(child.personId),
      ...(child.relationships && {
        relationships: Object.fromEntries(
          Object.entries(child.relationships).map(([id, kind]) => [to(id), kind]),
        ),
      }),
    })),
  }
}

/** Which of the tree's families each of the file's joins. `placed` has their people's new IDs. */
function familyMatches(
  file: readonly Family[],
  placed: readonly Family[],
  tree: readonly Family[],
  people: ReadonlyMap<string, string>,
): Map<string, string> {
  const stored = new Map(tree.map((family) => [family.id, family]))
  const placedById = new Map(placed.map((family) => [family.id, family]))
  const joined = new Map<string, Family>()
  const matches = new Map<string, string>()
  const refused = new Set<string>()
  const take = (found: { a: string; b: string }[]) => {
    for (const { a, b } of found) {
      const [own, theirs] = [joined.get(b) ?? stored.get(b), placedById.get(a)]
      if (own && theirs && canJoin(own, theirs)) {
        matches.set(a, b)
        // What one adds counts for the next that joins the same family.
        joined.set(b, { ...own, partners: [...new Set([...own.partners, ...theirs.partners])] })
      } else refused.add(a)
    }
  }
  take(matchFamilies(file, tree, people))
  // The same permanent ID says it's one family, but the owner's decisions say otherwise. It may
  // still be another of the tree's.
  const again = file
    .filter(({ id }) => refused.has(id))
    .map((family, n) => ({ ...family, raw: [], id: `refused ${String(n)}`, was: family.id }))
  const was = new Map(again.map((family) => [family.id, family.was]))
  take(matchFamilies(again, tree, people).map(({ a, b }) => ({ a: was.get(a) ?? a, b })))
  return matches
}

/** Whether two families can be one: a couple at most, with someone in common. */
function canJoin(own: Family, theirs: Family): boolean {
  if (new Set([...own.partners, ...theirs.partners]).size > 2) return false
  if (own.partners.some((id) => theirs.partners.includes(id))) return true
  const none = [own, theirs].filter(({ partners }) => partners.length === 0).length
  const sharesChild = own.children.some(({ personId }) =>
    theirs.children.some((child) => child.personId === personId),
  )
  return none === 2 || (none === 1 && sharesChild)
}

interface FamilyPlan {
  creates: Family[]
  updates: Family[]
}

/**
 * The plan without the new links that would make someone their own ancestor, or a child of
 * themselves, telling `onDropped` whose parents they'd have been.
 */
function withoutLoops(
  tree: readonly Family[],
  plan: FamilyPlan,
  onDropped: (personId: string) => void,
): FamilyPlan {
  const updated = new Map(plan.updates.map((family) => [family.id, family]))
  const inLoops = peopleInLoops([
    ...tree.map((family) => updated.get(family.id) ?? family),
    ...plan.creates,
  ])
  if (inLoops.size === 0) return plan

  // Rebuilds the links among those people one by one, the tree's own first.
  const children = new Map<string, Set<string>>()
  const link = (parent: string, child: string) => {
    const known = children.get(parent)
    if (known) known.add(child)
    else children.set(parent, new Set([child]))
  }
  const linkAll = ({ partners, children: members }: Family) => {
    for (const parent of partners) for (const { personId } of members) link(parent, personId)
  }
  const isBelow = (from: string, to: string) => {
    if (!inLoops.has(from) || !inLoops.has(to)) return false
    const seen = new Set<string>()
    const pending = [from]
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      if (next === to) return true
      if (seen.has(next)) continue
      seen.add(next)
      for (const child of children.get(next) ?? []) if (inLoops.has(child)) pending.push(child)
    }
    return false
  }
  tree.forEach(linkAll)

  const rebuilt = (family: Family, base?: Family): Family => {
    const was = new Set(base?.children.map(({ personId }) => personId))
    const partners = family.partners.filter((parent) => {
      if (!base || base.partners.includes(parent)) return true
      const below = base.children.filter(({ personId }) => isBelow(personId, parent))
      below.forEach(({ personId }) => {
        onDropped(personId)
      })
      return below.length === 0
    })
    const members = family.children.filter(({ personId }) => {
      if (was.has(personId) || !partners.some((parent) => isBelow(personId, parent))) return true
      onDropped(personId)
      return false
    })
    const kept: Family = {
      ...family,
      partners,
      children: members.map((child) => {
        if (!child.relationships) return child
        const { relationships, ...rest } = child
        const known = Object.entries(relationships).filter(([id]) => partners.includes(id))
        return { ...rest, ...(known.length > 0 && { relationships: Object.fromEntries(known) }) }
      }),
    }
    linkAll(kept)
    return kept
  }
  const stored = new Map(tree.map((family) => [family.id, family]))
  return {
    updates: plan.updates
      .map((family) => rebuilt(family, stored.get(family.id)))
      .filter((family) => valueKey(family) !== valueKey(stored.get(family.id))),
    creates: plan.creates.map((family) => rebuilt(family)),
  }
}

/** Everyone who is their own ancestor, or between two such people. */
function peopleInLoops(families: readonly Family[]): Set<string> {
  const parents = new Map<string, Set<string>>()
  const children = new Map<string, Set<string>>()
  const add = (map: Map<string, Set<string>>, key: string, value: string) => {
    const known = map.get(key)
    if (known) known.add(value)
    else map.set(key, new Set([value]))
  }
  const everyone = new Set<string>()
  for (const { partners, children: members } of families) {
    for (const parent of partners) {
      for (const { personId } of members) {
        add(parents, personId, parent)
        add(children, parent, personId)
        everyone.add(parent).add(personId)
      }
    }
  }
  // Takes away whoever has no parents left, then whoever has no children left.
  for (const [up, down] of [
    [parents, children],
    [children, parents],
  ] as const) {
    const pending = [...everyone].filter((id) => !up.get(id)?.size)
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      everyone.delete(next)
      for (const id of down.get(next) ?? []) {
        const left = up.get(id)
        left?.delete(next)
        if (left?.size === 0 && everyone.has(id)) pending.push(id)
      }
      down.delete(next)
    }
  }
  return everyone
}

/** Whether a family gives a child a birth parent, as it does when it doesn't say. */
const givesBirthParent = ({ partners, children }: Family, personId: string) =>
  children.some(
    (child) =>
      child.personId === personId &&
      partners.some((id) => (child.relationships?.[id] ?? 'birth') === 'birth'),
  )

/** Lists the tree's people whom the plan gives birth parents in another family. */
function reportOtherParents(
  tree: TreeRecords,
  plan: FamilyPlan,
  onOther: (personId: string) => void,
): void {
  const had = new Map<string, Set<string>>()
  for (const family of tree.families) {
    for (const { personId } of family.children) {
      if (!givesBirthParent(family, personId)) continue
      had.set(personId, (had.get(personId) ?? new Set()).add(family.id))
    }
  }
  for (const family of [...plan.updates, ...plan.creates]) {
    for (const { personId } of family.children) {
      const before = had.get(personId)
      if (before && !before.has(family.id) && givesBirthParent(family, personId)) onOther(personId)
    }
  }
}

// --- GEDCOM IDs and links kept as raw GEDCOM ---

/** GEDCOM 7's pointer to nothing. */
const VOID = 'VOID'

const PREFIXES: Record<string, string> = {
  REPO: 'R',
  OBJE: 'M',
  SUBM: 'U',
  NOTE: 'N',
  SNOTE: 'N',
}

const isOnlyName = ({ tag, children }: RawGedcom, wanted: string) =>
  tag === wanted && children.length === 1 && children[0]?.tag === 'NAME'

/** The submitter a download makes up when the tree has none, as GEDCOM needs one. */
const isMadeUpSubmitter = (record: RawGedcom) =>
  isOnlyName(record, 'SUBM') && record.children[0]?.value === 'Unknown'

/**
 * The GEDCOM IDs the file's records will have in the tree, so links kept as raw GEDCOM still
 * point to the right record. A matched record has the tree's; a new one keeps its own unless the
 * tree uses it.
 */
class GedcomIds {
  private readonly file: ImportFile
  /** The file's GEDCOM IDs, and what each will be. */
  private readonly ids = new Map<string, string>()
  /** The GEDCOM ID of each of the tree's records that had none and is linked to, by record ID. */
  private readonly given = new Map<string, string>()
  private readonly pointers = new Set<string>()
  /** The repositories of sources that take them from the file, by GEDCOM ID. */
  private readonly repositories = new Set<string | undefined>()
  private readonly taken = new Set<string>()
  private readonly counters = new Map<string, number>()
  private readonly added: RawGedcom[] = []

  constructor(
    file: ImportFile,
    tree: TreeRecords,
    kinds: Record<'people' | 'families' | 'sources', Ids>,
  ) {
    this.file = file
    collectPointers([file.people, file.families, file.sources, file.raw], this.pointers)
    const withRepository = new Set(tree.sources.flatMap((s) => (s.repository ? s.id : [])))
    for (const { id, repository } of file.sources) {
      const match = kinds.sources.matched.get(id)
      if (match === undefined || !withRepository.has(match)) {
        this.repositories.add(repository?.gedcomId)
      }
    }
    const treeIds = new Map<string, string>()
    for (const { id, gedcomId } of [...tree.people, ...tree.families, ...tree.sources]) {
      if (gedcomId === undefined) continue
      treeIds.set(id, gedcomId)
      this.taken.add(gedcomId)
    }
    for (const { xref } of tree.raw) if (xref !== undefined) this.taken.add(xref)

    const later: { gedcomId: string; prefix: string; recordId?: string }[] = []
    for (const [kind, prefix] of [
      ['people', 'I'],
      ['families', 'F'],
      ['sources', 'S'],
    ] as const) {
      for (const { id, gedcomId } of file[kind]) {
        if (gedcomId === undefined || this.ids.has(gedcomId)) continue
        const match = kinds[kind].matched.get(id)
        const known = match === undefined ? undefined : treeIds.get(match)
        if (known !== undefined) this.ids.set(gedcomId, known)
        else if (match === undefined) later.push({ gedcomId, prefix })
        else if (this.pointers.has(gedcomId)) later.push({ gedcomId, prefix, recordId: match })
      }
    }

    // Records kept raw that the tree has already, looking again while links to them settle.
    const unmatched = new Set(file.raw.filter((record) => !this.isUnneeded(record)))
    const held = new Map<string, RawGedcom[]>()
    for (const record of tree.raw) {
      const key = contentKey(record)
      held.set(key, [...(held.get(key) ?? []), record])
    }
    for (let found = true; found;) {
      found = false
      for (const record of unmatched) {
        const same = held.get(
          contentKey(record, (pointer) => this.ids.get(pointer) ?? `? ${pointer}`),
        )
        const match = same?.find(({ xref }) => xref === record.xref) ?? same?.[0]
        if (!match) continue
        unmatched.delete(record)
        if (record.xref !== undefined && match.xref !== undefined && !this.ids.has(record.xref)) {
          this.ids.set(record.xref, match.xref)
          found = true
        }
      }
    }
    for (const record of unmatched) {
      this.added.push(record)
      const { xref, tag } = record
      if (xref !== undefined) later.push({ gedcomId: xref, prefix: PREFIXES[tag] ?? 'X' })
    }

    for (const { gedcomId, prefix, recordId } of later) {
      if (this.ids.has(gedcomId)) continue
      const id = this.free(gedcomId, prefix)
      this.ids.set(gedcomId, id)
      if (recordId !== undefined) this.given.set(recordId, id)
    }
    // A link to nothing must not come to point to one of the tree's records.
    for (const pointer of this.pointers) {
      if (pointer !== VOID && !this.ids.has(pointer)) this.ids.set(pointer, this.free(pointer, 'X'))
    }
  }

  /** The GEDCOM ID a record will have, given the file's and its record ID in the tree. */
  of(gedcomId: string | undefined, recordId: string): string | undefined {
    return this.given.get(recordId) ?? (gedcomId === undefined ? undefined : this.ids.get(gedcomId))
  }

  /** Whether a link kept as raw GEDCOM points to it. */
  isUsed(gedcomId: string | undefined): boolean {
    return gedcomId !== undefined && this.pointers.has(gedcomId)
  }

  link(pointer: string): string {
    return this.ids.get(pointer) ?? pointer
  }

  /** The file's records to keep raw that the tree lacks, with their new IDs and links. */
  newRaw(): RawGedcom[] {
    return this.added.map((record) => {
      const { xref, ...rest } = translated(record, new Map(), this)
      return { ...rest, ...(xref !== undefined && { xref: this.link(xref) }) }
    })
  }

  /** Records that say nothing: our own downloads make them up to keep to the format. */
  private isUnneeded(record: RawGedcom): boolean {
    if (this.isUsed(record.xref)) return false
    return (
      isMadeUpSubmitter(record) ||
      (isOnlyName(record, 'REPO') && !this.repositories.has(record.xref))
    )
  }

  private free(wanted: string, prefix: string): string {
    let id = wanted
    let next = this.counters.get(prefix) ?? 1
    // Nor one of the file's own, which another record may yet keep.
    while (this.taken.has(id) || (id !== wanted && this.isInFile(id))) {
      id = `${prefix}${String(next++)}`
    }
    this.counters.set(prefix, next)
    this.taken.add(id)
    return id
  }

  private fileIds: Set<string> | undefined

  private isInFile(id: string): boolean {
    this.fileIds ??= new Set([
      ...[...this.file.people, ...this.file.families, ...this.file.sources].flatMap(
        ({ gedcomId }) => gedcomId ?? [],
      ),
      ...this.file.raw.flatMap(({ xref }) => xref ?? []),
    ])
    return this.fileIds.has(id)
  }
}

/** Every link in a value's raw GEDCOM, and from sources to their repositories. */
function collectPointers(value: unknown, into: Set<string>): void {
  if (Array.isArray(value)) for (const item of value) collectPointers(item, into)
  else if (typeof value === 'object' && value !== null) {
    for (const [key, part] of Object.entries(value)) {
      if (key === 'pointer' && typeof part === 'string') into.add(part)
      else collectPointers(part, into)
    }
  }
}

/** A raw record's content without its ID, with its links translated, to compare with another's. */
function contentKey(record: RawGedcom, link: (pointer: string) => string = (same) => same): string {
  const linked = (node: RawGedcom): RawGedcom => ({
    ...node,
    ...(node.pointer !== undefined && { pointer: link(node.pointer) }),
    children: node.children.map(linked),
  })
  return valueKey({ ...linked(record), xref: undefined })
}

/** A copy with its citations, links and repository pointing to the tree's records. */
function translated<T>(value: T, sources: ReadonlyMap<string, string>, links: GedcomIds): T {
  const walk = (part: unknown, key?: string): unknown => {
    if (typeof part === 'string') {
      if (key === 'sourceId') return sources.get(part) ?? part
      return key === 'pointer' ? links.link(part) : part
    }
    if (Array.isArray(part)) return part.map((item) => walk(item))
    if (typeof part !== 'object' || part === null) return part
    const copy = Object.fromEntries(
      Object.entries(part).map(([name, item]) => [name, walk(item, name)]),
    )
    if (key === 'repository' && typeof copy.gedcomId === 'string') {
      copy.gedcomId = links.link(copy.gedcomId)
    }
    return copy
  }
  return walk(value) as T
}
