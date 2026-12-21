import { describe, expect, it } from 'vitest'
import { findFamilyDataFiles } from './check-family-data.ts'

describe('findFamilyDataFiles', () => {
  it('flags family tree files anywhere in the repository', () => {
    expect(
      findFamilyDataFiles([
        'family.ged',
        'docs/export.GED',
        'apps/api/src/tree.gedcom',
        'backup.gdz',
        'old/data.gramps',
        'old/package.gpkg',
      ]),
    ).toEqual([
      'family.ged',
      'docs/export.GED',
      'apps/api/src/tree.gedcom',
      'backup.gdz',
      'old/data.gramps',
      'old/package.gpkg',
    ])
  })

  it('allows synthetic GEDCOM fixtures', () => {
    expect(
      findFamilyDataFiles([
        'packages/gedcom/fixtures/synthetic/three-generations.ged',
        'packages/gedcom/fixtures/synthetic/v7/minimal.gedcom',
      ]),
    ).toEqual([])
  })

  it('does not treat other fixture folders as synthetic', () => {
    expect(
      findFamilyDataFiles([
        'packages/gedcom/fixtures/real/smith.ged',
        'packages/gedcom/fixtures/synthetic-ish/smith.ged',
      ]),
    ).toEqual([
      'packages/gedcom/fixtures/real/smith.ged',
      'packages/gedcom/fixtures/synthetic-ish/smith.ged',
    ])
  })

  it('only allows GEDCOM files as fixtures, not Gramps databases', () => {
    expect(findFamilyDataFiles(['packages/gedcom/fixtures/synthetic/tree.gramps'])).toEqual([
      'packages/gedcom/fixtures/synthetic/tree.gramps',
    ])
  })

  it('ignores ordinary files', () => {
    expect(findFamilyDataFiles(['README.md', 'packages/gedcom/src/line.ts', 'ged.txt'])).toEqual([])
  })
})
