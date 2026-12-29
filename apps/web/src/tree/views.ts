/**
 * The tree's two views (ADR 0013, #156), and how many generations each shows. No layout code
 * here, so the address can be read without downloading the layouts (ADR 0010).
 */

/** Whole family first: it's what the tree opens on. */
export const TREE_VIEWS = ['family', 'hourglass'] as const
export type TreeViewName = (typeof TREE_VIEWS)[number]

export const DEFAULT_VIEW: TreeViewName = 'family'

export const VIEW_LABELS: Readonly<Record<TreeViewName, string>> = {
  family: 'Whole family',
  hourglass: 'Hourglass',
}

export interface GenerationRange {
  /** Shown when the address doesn't say; left out of the address when chosen. */
  usual: number
  min: number
  max: number
}

/**
 * Generations each way in each view (#160): at least the parents above, and the person alone
 * below. Whole family stops at 4, since each generation also brings in cousins.
 */
export const VIEW_GENERATIONS: Readonly<
  Record<TreeViewName, { up: GenerationRange; down: GenerationRange }>
> = {
  family: { up: { usual: 2, min: 1, max: 4 }, down: { usual: 2, min: 0, max: 4 } },
  hourglass: { up: { usual: 3, min: 1, max: 10 }, down: { usual: 2, min: 0, max: 10 } },
}

/** The view an address names, or Whole family. */
export function viewOf(name: string | undefined): TreeViewName {
  return TREE_VIEWS.find((view) => view === name) ?? DEFAULT_VIEW
}

/** The generations to show for a number in the address: the usual one, or within the limits. */
export function generationsShown(range: GenerationRange, asked: number | undefined): number {
  return Math.min(range.max, Math.max(range.min, asked ?? range.usual))
}
