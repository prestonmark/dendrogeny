import { useState } from 'react'
import type { Api } from '../api.ts'
import { useServices } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { EVERYTHING, type Look } from './all-photos.ts'

/** How many are shown at first, and how many more each time: rows of two, three or four. */
export const PAGE = 24

interface View {
  look: Look
  /** How many of them are shown. */
  shown: number
}

/*
 * How each tree's photos were last looked at, so that coming back from one finds the same list,
 * and a photo's Next goes on as they were listed (#242). In memory only, and never in the
 * address: a search can be a name, and browser history is kept on disk (ADR 0010).
 */
const last = new WeakMap<Api, Map<string, View>>()

const lastView = (api: Api, treeId: string): View =>
  last.get(api)?.get(treeId) ?? { look: EVERYTHING, shown: PAGE }

/** How the tree's photos are being looked at, kept for next time. */
export function useView(): readonly [View, (view: View) => void] {
  const { api } = useServices()
  const { treeId } = useTree().tree
  const [view, setView] = useState(() => lastView(api, treeId))
  const keep = (next: View) => {
    setView(next)
    const views = last.get(api) ?? new Map<string, View>()
    last.set(api, views.set(treeId, next))
  }
  return [view, keep]
}

/** How they were last looked at, for the page of one of them. */
export function useLastLook(): Look {
  const { api } = useServices()
  return lastView(api, useTree().tree.treeId).look
}
