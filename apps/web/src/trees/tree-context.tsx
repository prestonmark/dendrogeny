import type { TreeGraph, TreeSummary } from '@dendrogeny/domain'
import { createContext, useContext } from 'react'

/** The tree a page is in: the person's membership of it, and its graph. */
export interface TreeContextValue {
  tree: TreeSummary
  graph: TreeGraph
}

export const TreeContext = createContext<TreeContextValue | null>(null)

export function useTree(): TreeContextValue {
  const value = useContext(TreeContext)
  if (!value) throw new Error('useTree outside a tree')
  return value
}
