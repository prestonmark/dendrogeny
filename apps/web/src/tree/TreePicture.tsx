import type { TreeGraphPerson } from '@dendrogeny/domain'
import { Fragment, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { lifeYears } from '../people/life-years.ts'
import {
  BOX_HEIGHT,
  BOX_WIDTH,
  boxCenter,
  boxLines,
  familyLines,
  hiddenMarker,
  lineKey,
  partnersLine,
  NAME_LINE,
  pictureBounds,
  YEARS_LINE,
  type BoxLine,
} from './drawing.ts'
import { FOCUS_KEY, type TreeLayout } from './layout.ts'

/**
 * The tree as a plain picture, for printing and "Save as image" (ADR 0010, #93): the same
 * boxes and lines as on screen, black on white, with colours and fonts written on each
 * element instead of the app's classes, so a saved file looks the same on its own. It has
 * no buttons, focus rings or "Add a parent": placeholders say "Not recorded".
 *
 * It lives at the end of the page's body, outside the app, hidden until printed: the print
 * style sheet in index.css then shows it alone, scaled to fit the page. It only exists while
 * the tree is open, so other pages print as they are.
 */

const INK = '#000000'
const PAPER = '#ffffff'
const FONTS = "system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
/** The saved file's name, which names no one: browsers keep a list of downloads on disk. */
const FILE_NAME = 'family-tree.svg'

const LINE_TEXT: Record<BoxLine['kind'], { fontSize: number; fontWeight?: number; italic?: true }> =
  {
    name: { fontSize: NAME_LINE.size, fontWeight: 600 },
    'no-name': { fontSize: NAME_LINE.size, italic: true },
    years: { fontSize: YEARS_LINE.size },
  }

export function PrintedTree(props: TreePictureProps) {
  return createPortal(
    <div data-print-tree="" aria-hidden="true">
      <TreePicture {...props} />
    </div>,
    document.body,
  )
}

interface TreePictureProps {
  layout: TreeLayout
  people: ReadonlyMap<string, TreeGraphPerson>
  title: string
  pictureRef?: Ref<SVGSVGElement>
}

function TreePicture({ layout, people, title, pictureRef }: TreePictureProps) {
  const bounds = pictureBounds(layout.boxes)
  const byKey = new Map(layout.boxes.map((box) => [box.key, box]))
  const nameOf = (personId: string) => people.get(personId)?.name ?? ''
  return (
    <svg
      ref={pictureRef}
      role="img"
      viewBox={`${String(bounds.x)} ${String(bounds.y)} ${String(bounds.width)} ${String(bounds.height)}`}
      width={bounds.width}
      height={bounds.height}
      fontFamily={FONTS}
      fill={INK}
    >
      <title>{title}</title>
      <rect x={bounds.x} y={bounds.y} width={bounds.width} height={bounds.height} fill={PAPER} />
      {layout.connectors.map((connector) => {
        if (connector.kind === 'partners') {
          const d = partnersLine(connector, byKey)
          return d === undefined ? null : (
            <path key={lineKey(connector)} d={d} fill="none" stroke={INK} strokeWidth={2} />
          )
        }
        const lines = familyLines(connector, byKey, nameOf)
        if (!lines) return null
        return (
          <Fragment key={lineKey(connector)}>
            <path d={lines.drop} fill="none" stroke={INK} strokeWidth={1.5} />
            {lines.children.map((child) => (
              <Fragment key={child.key}>
                <path
                  d={child.d}
                  fill="none"
                  stroke={INK}
                  strokeWidth={1.5}
                  strokeDasharray={child.dashes}
                />
                {child.label && (
                  <text
                    x={child.label.x}
                    y={child.label.y}
                    dominantBaseline="middle"
                    fontSize={YEARS_LINE.size}
                    fontStyle="italic"
                  >
                    {child.label.text}
                  </text>
                )}
              </Fragment>
            ))}
          </Fragment>
        )
      })}
      {layout.hidden.map((marker) => {
        const drawn = hiddenMarker(marker, byKey)
        if (!drawn) return null
        const { tag } = drawn
        return (
          <g key={`h:${marker.familyId}:${marker.parents.join('+')}`}>
            <path d={drawn.drop} fill="none" stroke={INK} strokeWidth={1.5} />
            <rect {...tag} rx={tag.height / 2} fill={PAPER} stroke={INK} strokeDasharray="4 3" />
            <text
              x={tag.x + tag.width / 2}
              y={tag.y + tag.height / 2}
              textAnchor="middle"
              dominantBaseline="middle"
              fontSize={YEARS_LINE.size}
              fontStyle="italic"
            >
              {drawn.text}
            </text>
          </g>
        )
      })}
      {layout.boxes.map((box) => {
        const { x, y } = boxCenter(box)
        const outline = {
          x: x - BOX_WIDTH / 2,
          y: y - BOX_HEIGHT / 2,
          width: BOX_WIDTH,
          height: BOX_HEIGHT,
          rx: 12,
          stroke: INK,
        }
        if (box.kind === 'missing-parent') {
          return (
            <g key={box.key}>
              <rect {...outline} fill="none" strokeDasharray="4 4" />
              <text
                x={x}
                y={y}
                textAnchor="middle"
                dominantBaseline="middle"
                fontSize={YEARS_LINE.size}
                fontStyle="italic"
              >
                Not recorded
              </text>
            </g>
          )
        }
        const person = people.get(box.personId)
        const lines = boxLines(person?.name ?? '', person && lifeYears(person), y)
        const current = box.key === FOCUS_KEY
        return (
          <g key={`${box.key}:${box.personId}`}>
            <rect
              {...outline}
              fill={PAPER}
              strokeWidth={current ? 3 : 1}
              strokeDasharray={box.repeated ? '6 3' : undefined}
            />
            <text textAnchor="middle">
              {lines.map((line, position) => {
                const look = LINE_TEXT[line.kind]
                return (
                  <Fragment key={position}>
                    {position > 0 && ' '}
                    <tspan
                      x={x}
                      y={line.baseline}
                      fontSize={look.fontSize}
                      fontWeight={look.fontWeight}
                      fontStyle={look.italic && 'italic'}
                    >
                      {line.text}
                    </tspan>
                  </Fragment>
                )
              })}
            </text>
          </g>
        )
      })}
    </svg>
  )
}

/** Downloads a picture as a standalone SVG file. */
export function savePicture(picture: SVGSVGElement): void {
  const text = `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(picture)}`
  const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }))
  const link = document.createElement('a')
  link.href = url
  link.download = FILE_NAME
  link.click()
  // Some browsers start the download after the click returns.
  setTimeout(() => {
    URL.revokeObjectURL(url)
  }, 60_000)
}
