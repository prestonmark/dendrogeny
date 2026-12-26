import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { REPORT } from '../testing/fake-api.ts'
import { ImportReport } from './ImportReport.tsx'

afterEach(cleanup)

describe('the import report', () => {
  it('counts what was imported', () => {
    render(<ImportReport report={REPORT} />)
    for (const row of ['People 40', 'Families 15', 'Sources 3', 'Citations 12', 'Notes 4']) {
      expect(screen.getByRole('row', { name: row })).toBeDefined()
    }
  })

  it('lists each warning by what it means, how often and on which lines, with its code', () => {
    render(<ImportReport report={REPORT} />)
    const warnings = within(screen.getByRole('list', { name: 'Warnings' })).getAllByRole('listitem')
    expect(warnings.map((item) => item.textContent)).toEqual([
      "A value that isn't one GEDCOM allows, which was left out. 6 times: lines 6, 8, 10, 12, 14 and more. unrecognised-value",
      'A link to a record that is missing or of the wrong kind, which was dropped. Once: line 18. dropped-link',
    ])
  })

  it('shows a code it has no words for as it is', () => {
    render(
      <ImportReport
        report={{ ...REPORT, warnings: [{ code: 'something-new', count: 2, lineNumbers: [3] }] }}
      />,
    )
    const list = screen.getByRole('list', { name: 'Warnings' })
    expect(within(list).getByRole('listitem').textContent).toBe(
      'something-new. 2 times: lines 3 and more.',
    )
  })

  it('says when there were no warnings', () => {
    render(<ImportReport report={{ ...REPORT, warnings: [] }} />)
    expect(screen.queryByRole('list', { name: 'Warnings' })).toBeNull()
    expect(screen.getByText('No warnings.')).toBeDefined()
  })

  it('lists problems reading the file the same way', () => {
    render(<ImportReport report={REPORT} />)
    const problems = within(
      screen.getByRole('list', { name: 'Problems reading the file' }),
    ).getAllByRole('listitem')
    expect(problems.map((item) => item.textContent)).toEqual([
      'No TRLR line at the end, so the file may be cut short. Once. missing-trailer',
    ])
  })

  it('leaves out problems when there were none', () => {
    render(<ImportReport report={{ ...REPORT, problems: [] }} />)
    expect(screen.queryByRole('heading', { name: 'Problems reading the file' })).toBeNull()
  })

  it('warns that records marked private in the old program are visible to every member', () => {
    render(<ImportReport report={REPORT} />)
    expect(
      screen.getByText(
        '2 records were marked private in the old program. Here every member of the tree can see them.',
      ),
    ).toBeDefined()
  })

  it('leaves that out when no record was marked private', () => {
    render(<ImportReport report={{ ...REPORT, restrictedRecords: 0 }} />)
    expect(screen.queryByText(/marked private/)).toBeNull()
  })

  it('lists what was kept as GEDCOM to write back on export, by tag', () => {
    render(<ImportReport report={REPORT} />)
    expect(screen.getByRole('row', { name: 'REPO 1' })).toBeDefined()
    expect(screen.getByRole('row', { name: 'SUBM 1' })).toBeDefined()
  })
})
