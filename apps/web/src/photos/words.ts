import type { PrepareProblem } from './prepare.ts'

/** Why a file can't be added, and what to do. */
export const PREPARE_PROBLEM_WORDS: Record<PrepareProblem, string> = {
  not_supported:
    "This isn't a photo or document the site can keep. Choose a JPEG, PNG, WebP or PDF.",
  heic: "This is a HEIC photo, which this browser can't open. Save it as a JPEG first: in Preview on a Mac, choose File, then Export. In Photos on Windows, choose Save as. Or add it on an iPhone, which can open it.",
  damaged: "This photo couldn't be opened. The file may be damaged, or have too many pixels.",
  too_large: 'This file is too large. A photo or PDF can be up to 25 MB.',
}

const count = (n: number, one: string) => `${String(n)} ${one}${n === 1 ? '' : 's'}`

/** Such as "2 photos and 1 document". */
export function countWords({ photos, documents }: { photos: number; documents: number }): string {
  return [
    ...(photos > 0 ? [count(photos, 'photo')] : []),
    ...(documents > 0 ? [count(documents, 'document')] : []),
  ].join(' and ')
}

/** Says what was just added, such as "2 photos and 1 document added." */
export function addedWords(added: { photos: number; documents: number }): string {
  return `${countWords(added)} added.`
}

/** A file's size in MB, or in KB when it's small. */
export function sizeWords(bytes: number): string {
  if (bytes < 100_000) return `${String(Math.max(1, Math.round(bytes / 1000)))} KB`
  return `${(bytes / 1_000_000).toFixed(1)} MB`
}
