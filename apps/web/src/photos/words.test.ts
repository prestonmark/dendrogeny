import { expect, it } from 'vitest'
import { PREPARE_PROBLEMS } from './prepare.ts'
import { PREPARE_PROBLEM_WORDS } from './words.ts'

it('says why each kind of file is refused, and what to do', () => {
  for (const problem of PREPARE_PROBLEMS) expect(PREPARE_PROBLEM_WORDS[problem]).toMatch(/\.$/)
  expect(PREPARE_PROBLEM_WORDS.heic).toMatch(/JPEG/)
  expect(PREPARE_PROBLEM_WORDS.not_supported).toMatch(/JPEG, PNG, WebP or PDF/)
  expect(PREPARE_PROBLEM_WORDS.too_large).toMatch(/25 MB/)
})
