import type { ChildRelationship } from './records.ts'
import type { GraphFamily, GraphPerson } from './graph.ts'

/**
 * Test data: the people and families of `fixtures/synthetic/sample-family-5.5.1.ged`, with
 * GEDCOM IDs as record IDs so tests read like the fixture's README. The domain package can't
 * read GEDCOM, so `packages/gedcom/src/sample-family-table.test.ts` checks that this table
 * matches the file.
 */

const SEXES: Record<string, GraphPerson['sex']> = { m: 'male', f: 'female', u: 'unknown' }

export const SAMPLE_PEOPLE: GraphPerson[] = (
  'I1:m I2:f I3:m I4:f I5:m I6:f I7:f I8:m I9:f I10:m I11:f I12:f I13:m I14:m I15:f I16:m ' +
  'I17:m I18:f I19:m I20:f I21:f I22:f I23:m I24:f I25:m I26:m I27:m I28:m I29:f I30:f I31:m ' +
  'I32:f I33:m I34:f I35:m I36:f I37:f I38:u I39:u I40:m'
)
  .split(' ')
  .map((entry) => {
    const [id = '', sex = 'u'] = entry.split(':')
    return { id, sex: SEXES[sex] ?? 'unknown' }
  })

type Child = string | [string, Record<string, ChildRelationship>]

function family(id: string, partners: string[], ...children: Child[]): GraphFamily {
  return {
    id,
    partners,
    children: children.map((child) =>
      typeof child === 'string'
        ? { personId: child }
        : { personId: child[0], relationships: child[1] },
    ),
  }
}

export const SAMPLE_FAMILIES: GraphFamily[] = [
  family('F1', ['I1', 'I2'], 'I5', 'I6'),
  family('F2', ['I3', 'I4'], 'I7'),
  family('F3', ['I5', 'I7'], 'I10', 'I11'),
  family('F4', ['I8', 'I6'], 'I12', 'I13'),
  family('F5', ['I5', 'I9'], ['I40', { I5: 'step' }], 'I14'),
  family('F6', ['I10', 'I12'], 'I17', 'I18'),
  family('F7', ['I13', 'I15'], 'I19'),
  family('F8', ['I16', 'I15'], ['I20', { I15: 'step' }], ['I19', { I16: 'adopted' }], 'I21'),
  family('F9', ['I16'], 'I20'),
  family(
    'F10',
    ['I14', 'I25'],
    ['I26', { I14: 'foster', I25: 'foster' }],
    ['I39', { I14: 'foster', I25: 'foster' }],
  ),
  family('F11', ['I17', 'I22'], 'I28', 'I29', 'I30', 'I31'),
  family('F12', ['I23', 'I18'], 'I32', 'I33', 'I38'),
  family('F13', ['I19', 'I24'], 'I34', 'I35'),
  family('F14', ['I27', 'I21'], 'I36'),
  family('F15', ['I9'], 'I40'),
]
