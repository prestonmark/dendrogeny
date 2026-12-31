import { MAX_OWNED_TREES, MAX_TREE_NAME_LENGTH, treeNameProblem } from '@dendrogeny/domain'

/** What to say beside a tree name field, or undefined when the name will do. */
export function treeNameMessage(name: string): string | undefined {
  switch (treeNameProblem(name)) {
    case 'empty':
      return 'Give the tree a name.'
    case 'too_long':
      return `Keep the name to ${String(MAX_TREE_NAME_LENGTH)} characters or fewer.`
    // It goes into invitation emails, so it can't send anyone elsewhere (#144).
    case 'web_address':
      return "Tree names can't contain web addresses."
    case undefined:
      return undefined
  }
}

/** For anyone who already owns as many trees as they can (ADR 0011). */
export const TREE_LIMIT = `You already own ${String(MAX_OWNED_TREES)} trees, the most anyone can. Delete one to make room.`

/** The name filled in for a clone (#219): "Copy of" the tree's, cut to the longest allowed. */
export function copyName(treeName: string): string {
  let copy = 'Copy of '
  // Whole characters, so one stored as a pair, such as an emoji, isn't cut in half.
  for (const character of treeName) {
    if (copy.length + character.length > MAX_TREE_NAME_LENGTH) break
    copy += character
  }
  return copy.trimEnd()
}
