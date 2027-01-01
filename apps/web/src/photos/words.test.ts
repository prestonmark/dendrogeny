import { expect, it } from 'vitest'
import { PREPARE_PROBLEMS } from './prepare.ts'
import { addedWords, PREPARE_PROBLEM_WORDS, sizeWords } from './words.ts'

it('says why each kind of file is refused, and what to do', () => {
  for (const problem of PREPARE_PROBLEMS) expect(PREPARE_PROBLEM_WORDS[problem]).toMatch(/\.$/)
  expect(PREPARE_PROBLEM_WORDS.heic).toMatch(/JPEG/)
  expect(PREPARE_PROBLEM_WORDS.not_supported).toMatch(/JPEG, PNG, WebP or PDF/)
  expect(PREPARE_PROBLEM_WORDS.too_large).toMatch(/25 MB/)
})

it('counts what was added', () => {
  expect(addedWords({ photos: 1, documents: 0 })).toBe('1 photo added.')
  expect(addedWords({ photos: 0, documents: 2 })).toBe('2 documents added.')
  expect(addedWords({ photos: 3, documents: 1 })).toBe('3 photos and 1 document added.')
})

it("gives a file's size in MB, or KB when it's small", () => {
  expect(sizeWords(12)).toBe('1 KB')
  expect(sizeWords(48_200)).toBe('48 KB')
  expect(sizeWords(2_400_000)).toBe('2.4 MB')
})
