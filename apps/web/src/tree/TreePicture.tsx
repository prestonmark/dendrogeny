import type { TreeGraphPerson } from '@dendrogeny/domain'
import { Fragment, useSyncExternalStore, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { lifeYears } from '../people/life-years.ts'
import {
  BOX_HEIGHT,
  BOX_WIDTH,
  boxCenter,
  boxContents,
  familyLines,
  hiddenMarker,
  lineKey,
  partnersLine,
  NAME_LINE,
  pictureBounds,
  YEARS_LINE,
  type BoxLine,
} from './drawing.ts'
import { FOCUS_KEY, type LayoutBox, type PersonBox, type TreeLayout } from './layout.ts'
import type { TreePhotos } from './tree-photos.ts'

/**
 * The tree as a plain picture, for printing and "Save as image" (ADR 0010, #93): the same
 * boxes and lines as on screen, black on white, with colours and fonts written on each
 * element instead of the app's classes, so a saved file looks the same on its own. It has
 * no buttons, focus rings or "Add a parent": placeholders say "Not recorded".
 *
 * It lives at the end of the page's body, outside the app, hidden until printed: the print
 * style sheet in index.css then shows it alone, scaled to fit the page. It only exists while
 * the tree is open, so other pages print as they are.
 *
 * Main photos are inside the picture itself (#241), as links to them stop working. Someone
 * whose photo hasn't loaded has a box without one, so there are no gaps.
 */

const INK = '#000000'
const PAPER = '#ffffff'
const FONTS = "system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
/** The saved file's name, which names no one: browsers keep a list of downloads on disk. */
const FILE_NAME = 'family-tree.svg'
const LONGEST_WAIT_MS = 5_000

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
  /** Undefined when photos are turned off. */
  photos?: TreePhotos | undefined
  pictureRef?: Ref<SVGSVGElement>
}

function TreePicture({ layout, people, title, photos, pictureRef }: TreePictureProps) {
  const bounds = pictureBounds(layout.boxes)
  const byKey = new Map(layout.boxes.map((box) => [box.key, box]))
  const nameOf = (personId: string) => people.get(personId)?.name ?? ''
  const anyPhotos =
    photos !== undefined &&
    layout.boxes.some((box) => box.kind === 'person' && people.get(box.personId)?.mainPhoto)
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
      {anyPhotos && <PhotoCorners id={PRINTED_CORNERS} />}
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
        if (box.kind === 'person') {
          return (
            <PictureBox
              key={`${box.key}:${box.personId}`}
              box={box}
              person={people.get(box.personId)}
              photos={photos}
            />
          )
        }
        const { x, y } = boxCenter(box)
        return (
          <g key={box.key}>
            <rect {...outlineOf(box)} fill="none" strokeDasharray="4 4" />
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
      })}
    </svg>
  )
}

const PRINTED_CORNERS = 'printed-photo-corners'

/** Rounds the corners of every photo that uses it, whatever its place. */
export function PhotoCorners({ id }: { id: string }) {
  return (
    <clipPath id={id} clipPathUnits="objectBoundingBox">
      <rect width={1} height={1} rx={0.16} />
    </clipPath>
  )
}

/** Someone's main photo, as `TreePhotos.get` gives it. */
export function usePhoto(
  photos: TreePhotos | undefined,
  person: TreeGraphPerson | undefined,
): string | null | undefined {
  const fileId = person?.mainPhoto
  return useSyncExternalStore(photos?.subscribe ?? neverChanges, () =>
    photos === undefined || fileId === undefined ? null : photos.get(fileId),
  )
}

const neverChanges = () => () => undefined

function outlineOf(box: LayoutBox) {
  const { x, y } = boxCenter(box)
  return {
    x: x - BOX_WIDTH / 2,
    y: y - BOX_HEIGHT / 2,
    width: BOX_WIDTH,
    height: BOX_HEIGHT,
    rx: 12,
    stroke: INK,
  }
}

function PictureBox({
  box,
  person,
  photos,
}: {
  box: PersonBox
  person: TreeGraphPerson | undefined
  photos: TreePhotos | undefined
}) {
  const photo = usePhoto(photos, person) ?? undefined
  const { text, lines, ...contents } = boxContents(
    boxCenter(box),
    person?.name ?? '',
    person && lifeYears(person),
    photo !== undefined,
  )
  return (
    <g>
      <rect
        {...outlineOf(box)}
        fill={PAPER}
        strokeWidth={box.key === FOCUS_KEY ? 3 : 1}
        strokeDasharray={box.repeated ? '6 3' : undefined}
      />
      {contents.photo && (
        <image
          {...contents.photo}
          href={photo}
          preserveAspectRatio="xMidYMid slice"
          clipPath={`url(#${PRINTED_CORNERS})`}
        />
      )}
      <text textAnchor={text.anchor}>
        {lines.map((line, position) => {
          const look = LINE_TEXT[line.kind]
          return (
            <Fragment key={position}>
              {position > 0 && ' '}
              <tspan
                x={text.x}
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
}

/** Waits until a picture's photos can be drawn at once, as printing doesn't wait for them. */
export async function readyToDraw(picture: SVGSVGElement): Promise<void> {
  const images = [...picture.querySelectorAll<SVGImageElement & Partial<HTMLImageElement>>('image')]
  // One that can't be drawn is a gap in the picture, not a reason to stop.
  const all = Promise.allSettled(images.flatMap((image) => image.decode?.() ?? []))
  await Promise.race([all, new Promise((resolve) => setTimeout(resolve, LONGEST_WAIT_MS))])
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
