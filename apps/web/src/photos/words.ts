import type { PrepareProblem } from './prepare.ts'

/** Why a file can't be added, and what to do. */
export const PREPARE_PROBLEM_WORDS: Record<PrepareProblem, string> = {
  not_supported:
    "This isn't a photo or document the site can keep. Choose a JPEG, PNG, WebP or PDF.",
  heic: "This is a HEIC photo, which this browser can't open. Save it as a JPEG first: in Preview on a Mac, choose File, then Export. In Photos on Windows, choose Save as. Or add it on an iPhone, which can open it.",
  damaged: "This photo couldn't be opened. The file may be damaged, or have too many pixels.",
  too_large: 'This file is too large. A photo or PDF can be up to 25 MB.',
}
