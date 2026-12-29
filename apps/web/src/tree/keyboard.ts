import type { LayoutBox, TreeLayout } from './layout.ts'

export type Direction = 'up' | 'down' | 'left' | 'right'

/**
 * Where an arrow key moves to in the tree view (ADR 0010): up to the first parent shown, down
 * to the leftmost child, left and right to the next person in the row (a partner, sibling or
 * cousin). Undefined when there is no one that way. Placeholders for parents who aren't
 * recorded are skipped, unless `placeholders` is set: for editors, who can add a parent there.
 */
export function nextBox(
  layout: TreeLayout,
  from: string,
  direction: Direction,
  { placeholders = false }: { placeholders?: boolean } = {},
): string | undefined {
  const byKey = new Map(layout.boxes.map((box) => [box.key, box]))
  const reachable = (box: LayoutBox | undefined) =>
    box !== undefined && (box.kind === 'person' || placeholders)
  const canReach = (key: string) => reachable(byKey.get(key))

  if (direction === 'up' || direction === 'down') {
    // Families come left to right, as do their parents and children.
    for (const connector of layout.connectors) {
      if (connector.kind !== 'children') continue
      const children = connector.children.map((child) => child.key)
      const [near, far] =
        direction === 'up' ? [children, connector.parents] : [connector.parents, children]
      if (near.includes(from)) {
        const found = far.find(canReach)
        if (found !== undefined) return found
      }
    }
    return undefined
  }

  const current = byKey.get(from)
  if (!current) return undefined
  const row = layout.boxes
    .filter((box) => reachable(box) && box.generation === current.generation && box.key !== from)
    .filter((box) => (direction === 'left' ? box.x < current.x : box.x > current.x))
    .sort((a, b) => Math.abs(a.x - current.x) - Math.abs(b.x - current.x))
  return row[0]?.key
}
