import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { importGedcom, readGedcom, type ImportedTree } from '@dendrogeny/gedcom'
import type { LocalTable } from '../local/app.ts'
import { createDynamoRecordRepository } from '../records/dynamodb.ts'

export interface ImportedSample {
  imported: ImportedTree
  /** A record's ID from its GEDCOM ID, such as `I5` or `F3`, as the fixture's README names it. */
  idOf(gedcomId: string): string
  /** A record's GEDCOM ID from its ID. */
  gedcomIdOf(id: string): string | undefined
  /** Source IDs in file order. */
  sourceIds: string[]
}

/**
 * Stores the synthetic sample family (fixtures/synthetic/sample-family-5.5.1.ged) in a tree,
 * under fresh IDs, at tree version 0.
 */
export async function importSampleFamily(
  table: LocalTable,
  treeId: string,
): Promise<ImportedSample> {
  const bytes = await readFile(
    new URL('../../../../fixtures/synthetic/sample-family-5.5.1.ged', import.meta.url),
  )
  const read = readGedcom(bytes)
  if (!read.ok) throw new Error(`The sample family didn't read: ${read.error}`)
  const imported = importGedcom(read.file, { newId: randomUUID })

  await createDynamoRecordRepository(table).putMany(treeId, [
    ...imported.people.map((record) => ({ type: 'person' as const, record })),
    ...imported.families.map((record) => ({ type: 'family' as const, record })),
    ...imported.sources.map((record) => ({ type: 'source' as const, record })),
  ])

  const ids = new Map<string, string>()
  for (const record of [...imported.people, ...imported.families, ...imported.sources]) {
    if (record.gedcomId !== undefined) ids.set(record.gedcomId, record.id)
  }
  const gedcomIds = new Map([...ids].map(([gedcomId, id]) => [id, gedcomId]))

  return {
    imported,
    idOf(gedcomId) {
      const id = ids.get(gedcomId)
      if (id === undefined) throw new Error(`No ${gedcomId} in the sample family`)
      return id
    },
    gedcomIdOf: (id) => gedcomIds.get(id),
    sourceIds: imported.sources.map((source) => source.id),
  }
}
