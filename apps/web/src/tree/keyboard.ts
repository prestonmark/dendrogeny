import type { LayoutBox, TreeLayout } from './layout.ts'

export type Direction = 'up' | 'down' | 'left' | 'right'

/**
 * Where an arrow key moves to in the tree view (ADR 0010): up to the first parent shown, down
 * to the first child, left and right to the next person in the row (a partner, sibling or
 * cousin). Undefined when there is no one that way; placeholders are skipped.
 */
export function nextBox(
  layout: TreeLayout,
  from: string,
  direction: Direction,
): string | undefined {
  const byKey = new Map(layout.boxes.map((box) => [box.key, box]))
  const isPerson = (key: string) => byKey.get(key)?.kind === 'person'

  if (direction === 'up' || direction === 'down') {
    for (const connector of layout.connectors) {
      if (connector.kind !== 'child') continue
      if (direction === 'up' && connector.child === from && isPerson(connector.parent)) {
        return connector.parent
      }
      if (direction === 'down' && connector.parent === from && isPerson(connector.child)) {
        return connector.child
      }
    }
    return undefined
  }

  const current = byKey.get(from)
  if (!current) return undefined
  const row = layout.boxes
    .filter(
      (box): box is LayoutBox & { kind: 'person' } =>
        box.kind === 'person' && box.generation === current.generation && box.key !== from,
    )
    .filter((box) => (direction === 'left' ? box.x < current.x : box.x > current.x))
    .sort((a, b) => Math.abs(a.x - current.x) - Math.abs(b.x - current.x))
  return row[0]?.key
}
