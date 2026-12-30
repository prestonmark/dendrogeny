import { describe, expect, it } from 'vitest'
import { gedcomProblemMeaning, IMPORT_WARNING_CODES, importWarningMeaning } from './index.ts'
import { GEDCOM_PROBLEM_CODES } from './read.ts'

// The web app shows an import's report with these, as `pnpm gedcom-report` does.

describe('importWarningMeaning', () => {
  it('explains a warning code in plain words', () => {
    expect(importWarningMeaning('dropped-link')).toBe(
      'a link to a record that is missing or of the wrong kind, which was dropped',
    )
  })

  it('explains the permanent ID warnings (#194)', () => {
    expect(importWarningMeaning('malformed-uid')).toBe(
      "a permanent ID (_UID) that couldn't be read, kept as written",
    )
    expect(importWarningMeaning('repeated-uid')).toBe(
      'a permanent ID (_UID) used by an earlier record, kept as written, so the record got a new ID',
    )
  })

  it('explains every warning code the importer reports', () => {
    for (const code of IMPORT_WARNING_CODES) {
      expect(importWarningMeaning(code), code).toMatch(/^[a-z]/)
    }
  })

  it("returns undefined for a code it doesn't know, such as one from a newer version", () => {
    expect(importWarningMeaning('something-new')).toBeUndefined()
    expect(importWarningMeaning('toString')).toBeUndefined()
  })
})

describe('gedcomProblemMeaning', () => {
  it('explains every problem code the reader reports', () => {
    for (const code of GEDCOM_PROBLEM_CODES) {
      expect(gedcomProblemMeaning(code), code).toMatch(/^[a-z]/)
    }
  })

  it("returns undefined for a code it doesn't know", () => {
    expect(gedcomProblemMeaning('something-new')).toBeUndefined()
  })
})
