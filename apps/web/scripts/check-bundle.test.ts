// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { findTestCode, TEST_CODE_MARKERS } from './check-bundle.ts'

// The web build runs this check on dist (ADR 0010): the test sign-in lets anyone act as
// anyone against a local server, so a production build that contains it must fail.

describe('findTestCode', () => {
  it('passes a build without the test sign-in', () => {
    const files = [
      {
        name: 'assets/index-a1.js',
        text: 'fetch("/api/me",{headers:{Authorization:"Bearer "+t}})',
      },
      { name: 'assets/index-a1.css', text: '.text-ink{color:var(--color-ink)}' },
    ]
    expect(findTestCode(files)).toEqual([])
  })

  it.each(TEST_CODE_MARKERS)('finds %s in any file of the build', (marker) => {
    const files = [
      { name: 'assets/index-a1.js', text: 'createRoot(e).render(t)' },
      { name: 'assets/e2e-sign-in-b2.js', text: `const k="${marker}"` },
    ]
    expect(findTestCode(files)).toEqual(['assets/e2e-sign-in-b2.js'])
  })

  it('looks for the header name, the session key and the page that tries photos', () => {
    expect(TEST_CODE_MARKERS).toEqual(
      expect.arrayContaining(['x-test-user', 'dendrogeny:e2e-user', 'data-photo-check']) as unknown,
    )
  })
})
