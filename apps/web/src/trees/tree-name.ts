import { MAX_TREE_NAME_LENGTH, treeNameProblem } from '@dendrogeny/domain'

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
