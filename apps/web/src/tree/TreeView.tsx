import type { TreeGraph, TreeGraphPerson } from '@dendrogeny/domain'
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router'
import { select } from 'd3-selection'
import 'd3-transition'
import { zoom, zoomIdentity, zoomTransform, type D3ZoomEvent, type ZoomBehavior } from 'd3-zoom'
import {
  Fragment,
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from 'react'
import { lifeYears } from '../people/life-years.ts'
import type { TreeSearch } from '../router.tsx'
import {
  BOX_HEIGHT,
  BOX_WIDTH,
  boxCenter,
  centeredOn,
  connectorLook,
  DASHES,
  fitName,
  NAME_CHARACTERS,
  wrapText,
  YEARS_CHARACTERS,
  motionDuration,
  prefersReducedMotion,
  type ViewTransform,
} from './drawing.ts'
import { nextBox, type Direction } from './keyboard.ts'
import {
  FOCUS_KEY,
  indexTree,
  layoutTree,
  MAX_GENERATIONS,
  type Connector,
  type LayoutBox,
  type MissingParentBox,
  type PersonBox,
  type TreeIndex,
  type TreeLayout,
} from './layout.ts'
import { LINK } from '../ui.tsx'
import { outlineOf, type OutlinePerson } from './outline.ts'

/**
 * The tree view (ADR 0010, #85): the layout drawn in SVG, centered on one person. Tapping
 * someone recenters on them; d3-zoom handles dragging, pinching and the wheel, and reports a
 * transform that React applies. Loaded on its own, so d3 is only downloaded with the tree.
 */

const route = getRouteApi('/_app/trees/$treeId/')

const ZOOM_STEP = 1.25
const SCALES: [number, number] = [0.2, 2.5]
/** Space kept between a box reached with the keyboard and the edge of the view. */
const MARGIN = 16

const ARROWS: Readonly<Record<string, Direction>> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
}

/** Each graph is indexed once, however often the person or the generations change. */
const indexes = new WeakMap<TreeGraph, TreeIndex>()
function indexOf(graph: TreeGraph): TreeIndex {
  let index = indexes.get(graph)
  if (!index) {
    index = indexTree(graph)
    indexes.set(graph, index)
  }
  return index
}

/** What a box says, read out as its name: "Ivy Larkspur, about 1850 – 1921". */
function describe(person: TreeGraphPerson | undefined): string {
  const name = person?.name ? person.name : 'No name recorded'
  const years = person && lifeYears(person)
  return years === undefined ? name : `${name}, ${years}`
}

export interface TreeViewProps {
  treeId: string
  graph: TreeGraph
  focusId: string
  up: number
  down: number
  /** Editors and owners can add a parent from each placeholder (#91). */
  canAddParents?: boolean
}

export default function TreeView({
  treeId,
  graph,
  focusId,
  up,
  down,
  canAddParents = false,
}: TreeViewProps) {
  const search = route.useSearch()
  const navigate = useNavigate()
  const instructions = useId()

  const people = useMemo(() => new Map(graph.people.map((person) => [person.id, person])), [graph])
  const layout = useMemo(
    () => layoutTree(indexOf(graph), focusId, { up, down }),
    [graph, focusId, up, down],
  )

  const svgRef = useRef<SVGSVGElement>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  const zoomRef = useRef<ZoomBehavior<SVGSVGElement, unknown>>(null)
  const sizeRef = useRef({ width: 0, height: 0 })
  const boxRefs = useRef(new Map<string, SVGGElement>())
  const [view, setView] = useState<ViewTransform>({ x: 0, y: 0, k: 1 })

  /** Moves the view, gliding unless asked not to or the device asks for less motion. */
  const moveView = useCallback((to: ViewTransform, glide: boolean) => {
    const svg = svgRef.current
    const behaviour = zoomRef.current
    if (!svg || !behaviour) return
    const target = zoomIdentity.translate(to.x, to.y).scale(to.k)
    const duration = glide ? motionDuration(prefersReducedMotion()) : 0
    const selection = select(svg)
    if (duration > 0) {
      behaviour.transform(selection.transition().duration(duration), target)
    } else {
      selection.interrupt()
      behaviour.transform(selection, target)
    }
  }, [])

  const zoomBy = (factor: number) => {
    const svg = svgRef.current
    const behaviour = zoomRef.current
    if (!svg || !behaviour) return
    const duration = motionDuration(prefersReducedMotion())
    const selection = select(svg)
    if (duration > 0) behaviour.scaleBy(selection.transition().duration(duration), factor)
    else behaviour.scaleBy(selection, factor)
  }

  const center = () => {
    moveView(centeredOn({ x: 0, y: 0 }, sizeRef.current, 1), true)
  }

  // Gestures: d3-zoom keeps the transform on the element and reports each change.
  useLayoutEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    const behaviour = zoom<SVGSVGElement, unknown>()
      .scaleExtent(SCALES)
      .extent(() => [
        [0, 0],
        [sizeRef.current.width, sizeRef.current.height],
      ])
      .filter((event: Event) => {
        const { ctrlKey, button } = event as { ctrlKey?: boolean; button?: number }
        // A double click on a box is two taps on it, not a zoom.
        if (event.type === 'dblclick' && (event.target as Element).closest('[data-box]')) {
          return false
        }
        return (!ctrlKey || event.type === 'wheel') && !button
      })
      .on('zoom', (event: D3ZoomEvent<SVGSVGElement, unknown>) => {
        const { x, y, k } = event.transform
        setView({ x, y, k })
      })
    const selection = select(svg)
    selection.call(behaviour)
    zoomRef.current = behaviour
    return () => {
      selection.interrupt()
      selection.on('.zoom', null)
      zoomRef.current = null
    }
  }, [])

  // The view's size: when it changes, the point at its center stays there.
  useLayoutEffect(() => {
    const frame = frameRef.current
    const svg = svgRef.current
    if (!frame || !svg) return
    const measure = () => {
      const { width, height } = frame.getBoundingClientRect()
      const before = sizeRef.current
      if (width === before.width && height === before.height) return
      sizeRef.current = { width, height }
      const now = zoomTransform(svg)
      moveView(
        {
          x: now.x + (width - before.width) / 2,
          y: now.y + (height - before.height) / 2,
          k: now.k,
        },
        false,
      )
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(frame)
    return () => {
      observer.disconnect()
    }
  }, [moveView])

  // Recentering: the person tapped glides from where they were to the middle.
  const shown = useRef<{ focusId: string; layout: TreeLayout } | undefined>(undefined)
  const refocus = useRef(false)
  useLayoutEffect(() => {
    const before = shown.current
    if (layout) shown.current = { focusId, layout }
    const svg = svgRef.current
    if (!svg || !before || before.focusId === focusId) return
    const now = zoomTransform(svg)
    const target = centeredOn({ x: 0, y: 0 }, sizeRef.current, now.k)
    const was = before.layout.boxes.find((box) => box.kind === 'person' && box.personId === focusId)
    if (was) {
      const from = boxCenter(was)
      moveView({ x: now.x + now.k * from.x, y: now.y + now.k * from.y, k: now.k }, false)
      moveView(target, true)
    } else {
      moveView(target, false)
    }
    if (refocus.current) {
      refocus.current = false
      boxRefs.current.get(FOCUS_KEY)?.focus()
    }
  }, [focusId, layout, moveView])

  // The one tab stop in the tree: the center, until the arrow keys move it.
  const [active, setActive] = useState({ focusId, key: FOCUS_KEY })
  const activeKey =
    active.focusId === focusId &&
    layout?.boxes.some((box) => (box.kind === 'person' || canAddParents) && box.key === active.key)
      ? active.key
      : FOCUS_KEY

  if (!layout) return null

  const byKey = new Map(layout.boxes.map((box) => [box.key, box]))
  const linksTo = new Map<string, Set<string>>()
  for (const connector of layout.connectors) {
    if (connector.kind !== 'child') continue
    const kinds = linksTo.get(connector.child) ?? new Set()
    kinds.add(connector.relationship)
    linksTo.set(connector.child, kinds)
  }
  // One label per child where the lines meet, or one per line where they don't.
  const labelled = new Set<string>()
  const labelledChildren = new Set<string>()
  for (const connector of layout.connectors) {
    if (connector.kind !== 'child') continue
    if (linksTo.get(connector.child)?.size !== 1 || !labelledChildren.has(connector.child)) {
      labelled.add(lineKey(connector))
      labelledChildren.add(connector.child)
    }
  }
  const mixed = new Set([...linksTo].filter(([, kinds]) => kinds.size > 1).map(([child]) => child))
  const focusPerson = people.get(focusId)

  const recenter = (personId: string) => {
    void navigate({
      to: '/trees/$treeId',
      params: { treeId },
      search: { ...search, person: personId },
    })
  }

  const openPage = (personId: string) => {
    void navigate({ to: '/trees/$treeId/people/$personId', params: { treeId, personId } })
  }

  const more = (change: { up: number } | { down: number }) => {
    void navigate({
      to: '/trees/$treeId',
      params: { treeId },
      search: { ...search, ...change },
      replace: true,
    })
  }

  /** Brings a box reached with the keyboard into view. */
  const reveal = (box: LayoutBox) => {
    const svg = svgRef.current
    const { width, height } = sizeRef.current
    if (!svg || width === 0 || height === 0) return
    const now = zoomTransform(svg)
    const at = boxCenter(box)
    const x = now.x + now.k * at.x
    const y = now.y + now.k * at.y
    const halfX = (BOX_WIDTH / 2) * now.k + MARGIN
    const halfY = (BOX_HEIGHT / 2) * now.k + MARGIN
    const dx = x < halfX ? halfX - x : x > width - halfX ? width - halfX - x : 0
    const dy = y < halfY ? halfY - y : y > height - halfY ? height - halfY - y : 0
    if (dx !== 0 || dy !== 0) moveView({ x: now.x + dx, y: now.y + dy, k: now.k }, true)
  }

  /** Opens the form for a parent who isn't recorded, in the family shown, if there is one. */
  const addParent = (box: MissingParentBox) => {
    const child = byKey.get(box.childKey)
    if (child?.kind !== 'person') return
    void navigate({
      to: '/trees/$treeId/people/new',
      params: { treeId },
      search: {
        of: child.personId,
        as: 'parent',
        ...(box.familyId !== undefined && { family: box.familyId }),
      },
    })
  }

  const onKeyDown = (event: KeyboardEvent<SVGGElement>, box: LayoutBox) => {
    const direction = ARROWS[event.key]
    if (direction) {
      event.preventDefault()
      const next = nextBox(layout, box.key, direction, { placeholders: canAddParents })
      const target = next === undefined ? undefined : byKey.get(next)
      if (next === undefined || !target) return
      setActive({ focusId, key: next })
      boxRefs.current.get(next)?.focus()
      reveal(target)
    } else if (box.kind === 'missing-parent') {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        addParent(box)
      }
    } else if (event.key === 'Enter') {
      event.preventDefault()
      openPage(box.personId)
    } else if (event.key === ' ') {
      event.preventDefault()
      if (box.personId === focusId) return
      refocus.current = true
      recenter(box.personId)
    }
  }

  /** Tapping the person in the center opens their page; tapping anyone else centers them. */
  const onClick = (event: MouseEvent<SVGGElement>, box: PersonBox) => {
    if (box.personId === focusId) {
      openPage(box.personId)
      return
    }
    refocus.current = document.activeElement === event.currentTarget
    recenter(box.personId)
  }

  /** The name of the child whose parent a placeholder stands for. */
  const childName = (box: MissingParentBox) => {
    const child = byKey.get(box.childKey)
    const name = child?.kind === 'person' ? people.get(child.personId)?.name : undefined
    return name || 'someone with no name recorded'
  }

  const outline = outlineOf(layout)

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <ToolButton
          onClick={() => {
            more({ up: up + 1 })
          }}
          disabled={up >= MAX_GENERATIONS}
        >
          More generations above
        </ToolButton>
        <ToolButton
          onClick={() => {
            more({ down: down + 1 })
          }}
          disabled={down >= MAX_GENERATIONS}
        >
          More generations below
        </ToolButton>
      </div>

      <div
        ref={frameRef}
        className="relative h-[min(70dvh,40rem)] min-h-80 overflow-hidden rounded-2xl border border-line bg-page"
      >
        <svg
          ref={svgRef}
          role="group"
          aria-label={`Family tree centered on ${focusPerson?.name || 'No name recorded'}`}
          aria-describedby={instructions}
          className="block h-full w-full cursor-grab touch-none select-none active:cursor-grabbing"
        >
          <g
            data-viewport=""
            transform={`translate(${String(view.x)},${String(view.y)}) scale(${String(view.k)})`}
          >
            <g aria-hidden="true">
              {layout.connectors.map((connector) => (
                <Line
                  key={lineKey(connector)}
                  connector={connector}
                  byKey={byKey}
                  mixed={mixed}
                  labelled={connector.kind === 'child' && labelled.has(lineKey(connector))}
                />
              ))}
            </g>
            {layout.boxes.map((box) =>
              box.kind === 'person' ? (
                <PersonBoxView
                  key={`${box.key}:${box.personId}`}
                  box={box}
                  person={people.get(box.personId)}
                  current={box.key === FOCUS_KEY}
                  tabStop={box.key === activeKey}
                  boxRef={(element) => {
                    boxRefs.current.set(box.key, element)
                    return () => {
                      if (boxRefs.current.get(box.key) === element) boxRefs.current.delete(box.key)
                    }
                  }}
                  onFocus={() => {
                    setActive({ focusId, key: box.key })
                  }}
                  onKeyDown={(event) => {
                    onKeyDown(event, box)
                  }}
                  onClick={(event) => {
                    onClick(event, box)
                  }}
                />
              ) : canAddParents ? (
                <AddParentBox
                  key={box.key}
                  box={box}
                  label={`Add a parent of ${childName(box)}`}
                  tabStop={box.key === activeKey}
                  boxRef={(element) => {
                    boxRefs.current.set(box.key, element)
                    return () => {
                      if (boxRefs.current.get(box.key) === element) boxRefs.current.delete(box.key)
                    }
                  }}
                  onFocus={() => {
                    setActive({ focusId, key: box.key })
                  }}
                  onKeyDown={(event) => {
                    onKeyDown(event, box)
                  }}
                  onClick={() => {
                    addParent(box)
                  }}
                />
              ) : (
                <MissingParent key={box.key} box={box} />
              ),
            )}
          </g>
        </svg>
        <div role="group" aria-label="Zoom" className="absolute top-2 right-2 flex gap-2">
          <ToolButton
            label="Zoom in"
            onClick={() => {
              zoomBy(ZOOM_STEP)
            }}
          >
            +
          </ToolButton>
          <ToolButton
            label="Zoom out"
            onClick={() => {
              zoomBy(1 / ZOOM_STEP)
            }}
          >
            −
          </ToolButton>
          <ToolButton label="Center the tree" onClick={center}>
            Center
          </ToolButton>
        </div>
      </div>

      <Link
        to="/trees/$treeId/people/$personId"
        params={{ treeId, personId: focusId }}
        className={`${LINK} self-start`}
      >
        {focusPerson?.name ? `Open ${focusPerson.name}'s page` : "Open this person's page"}
      </Link>

      <p id={instructions} className="text-sm text-quiet">
        Tap someone to center the tree on them, and tap them again to open their page. Drag or pinch
        to move around. With a keyboard, the arrow keys move between relatives, Space centers the
        tree on the person selected and Enter opens their page.
      </p>

      {outline && (
        <section
          aria-label="People shown"
          className="sr-only focus-within:not-sr-only focus-within:rounded-2xl focus-within:border focus-within:border-line focus-within:bg-surface focus-within:p-4"
        >
          <ul>
            <OutlineItem node={outline} treeId={treeId} search={search} people={people} />
          </ul>
        </section>
      )}
    </div>
  )
}

function ToolButton({
  label,
  onClick,
  disabled = false,
  children,
}: {
  /** The button's name when its text is a symbol. */
  label?: string
  onClick: () => void
  disabled?: boolean
  children: string
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className="min-h-11 min-w-11 rounded-full border border-quiet bg-surface px-3 py-2 text-sm font-semibold text-ink shadow-sm hover:bg-highlight focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-50"
    >
      {children}
    </button>
  )
}

function PersonBoxView({
  box,
  person,
  current,
  tabStop,
  boxRef,
  onFocus,
  onKeyDown,
  onClick,
}: {
  box: PersonBox
  person: TreeGraphPerson | undefined
  current: boolean
  tabStop: boolean
  boxRef: (element: SVGGElement) => () => void
  onFocus: () => void
  onKeyDown: (event: KeyboardEvent<SVGGElement>) => void
  onClick: (event: MouseEvent<SVGGElement>) => void
}) {
  const { x, y } = boxCenter(box)
  const left = x - BOX_WIDTH / 2
  const top = y - BOX_HEIGHT / 2
  const label = describe(person)
  const lines = boxLines(person, y)
  return (
    <g
      ref={boxRef}
      data-box=""
      role="button"
      tabIndex={tabStop ? 0 : -1}
      aria-label={box.repeated ? `${label} (shown more than once)` : label}
      aria-current={current ? 'true' : undefined}
      onFocus={onFocus}
      onKeyDown={onKeyDown}
      onClick={onClick}
      className="group cursor-pointer outline-none"
    >
      <rect
        x={left}
        y={top}
        width={BOX_WIDTH}
        height={BOX_HEIGHT}
        rx={12}
        strokeDasharray={box.repeated ? '6 3' : undefined}
        className={
          current
            ? 'fill-highlight stroke-accent stroke-2'
            : 'fill-surface stroke-quiet group-hover:fill-highlight'
        }
      />
      <rect
        x={left - 4}
        y={top - 4}
        width={BOX_WIDTH + 8}
        height={BOX_HEIGHT + 8}
        rx={15}
        className="fill-none stroke-focus stroke-[3] opacity-0 group-focus-visible:opacity-100"
      />
      <text textAnchor="middle">
        {lines.map((line, position) => (
          // The spaces keep the words apart in the box's text, as its name reads them.
          <Fragment key={position}>
            {position > 0 && ' '}
            <tspan x={x} y={line.baseline} className={line.className}>
              {line.text}
            </tspan>
          </Fragment>
        ))}
      </text>
      <title>{label}</title>
    </g>
  )
}

const NAME_LINE = { height: 17, size: 14 }
const YEARS_LINE = { height: 15, size: 12 }

/** The lines of text in a box, centered on `y`: up to two of name and two of life years. */
function boxLines(person: TreeGraphPerson | undefined, y: number) {
  const name = person?.name ?? ''
  const years = person && lifeYears(person)
  const rows = [
    ...(name === ''
      ? [{ text: fitName(''), line: NAME_LINE, className: 'fill-quiet text-sm italic' }]
      : wrapText(name, NAME_CHARACTERS, 2).map((text) => ({
          text,
          line: NAME_LINE,
          className: 'fill-ink text-sm font-semibold',
        }))),
    ...(years === undefined ? [] : wrapText(years, YEARS_CHARACTERS, 2)).map((text) => ({
      text,
      line: YEARS_LINE,
      className: 'fill-quiet text-xs',
    })),
  ]
  let top = y - rows.reduce((sum, row) => sum + row.line.height, 0) / 2
  return rows.map(({ text, line, className }) => {
    // From the middle of the line to the baseline of its letters.
    const baseline = top + line.height / 2 + line.size * 0.35
    top += line.height
    return { text, className, baseline }
  })
}

/** The dashed box for a parent who isn't recorded, as a picture. */
function MissingParent({ box }: { box: LayoutBox }) {
  return (
    <g data-missing-parent="" aria-hidden="true">
      <MissingParentDrawing box={box} text="Not recorded" />
    </g>
  )
}

/** For editors, the placeholder is a button that opens the form for that parent (#91). */
function AddParentBox({
  box,
  label,
  tabStop,
  boxRef,
  onFocus,
  onKeyDown,
  onClick,
}: {
  box: LayoutBox
  label: string
  tabStop: boolean
  boxRef: (element: SVGGElement) => () => void
  onFocus: () => void
  onKeyDown: (event: KeyboardEvent<SVGGElement>) => void
  onClick: () => void
}) {
  const { x, y } = boxCenter(box)
  return (
    <g
      ref={boxRef}
      data-missing-parent=""
      role="button"
      tabIndex={tabStop ? 0 : -1}
      aria-label={label}
      onFocus={onFocus}
      onKeyDown={onKeyDown}
      onClick={onClick}
      className="group cursor-pointer outline-none"
    >
      <MissingParentDrawing box={box} text="Add a parent" interactive />
      <rect
        x={x - BOX_WIDTH / 2 - 4}
        y={y - BOX_HEIGHT / 2 - 4}
        width={BOX_WIDTH + 8}
        height={BOX_HEIGHT + 8}
        rx={15}
        className="fill-none stroke-focus stroke-[3] opacity-0 group-focus-visible:opacity-100"
      />
      <title>{label}</title>
    </g>
  )
}

function MissingParentDrawing({
  box,
  text,
  interactive = false,
}: {
  box: LayoutBox
  text: string
  interactive?: boolean
}) {
  const { x, y } = boxCenter(box)
  return (
    <>
      <rect
        x={x - BOX_WIDTH / 2}
        y={y - BOX_HEIGHT / 2}
        width={BOX_WIDTH}
        height={BOX_HEIGHT}
        rx={12}
        strokeDasharray="4 4"
        className={
          interactive
            ? 'fill-page stroke-quiet group-hover:fill-highlight'
            : 'fill-none stroke-line'
        }
      />
      <text
        x={x}
        y={y}
        textAnchor="middle"
        dominantBaseline="middle"
        className="fill-quiet text-xs italic"
      >
        {text}
      </text>
    </>
  )
}

function lineKey(connector: Connector): string {
  return connector.kind === 'partners'
    ? `p:${connector.from}:${connector.to}`
    : `c:${connector.parent}:${connector.child}`
}

/** Partners are joined side by side; a child hangs below each parent shown. */
function Line({
  connector,
  byKey,
  mixed,
  labelled,
}: {
  connector: Connector
  byKey: ReadonlyMap<string, LayoutBox>
  /** Children whose parents shown are linked to them in different ways. */
  mixed: ReadonlySet<string>
  /** Whether this line carries the label saying how the child is linked. */
  labelled: boolean
}) {
  if (connector.kind === 'partners') {
    const from = byKey.get(connector.from)
    const to = byKey.get(connector.to)
    if (!from || !to) return null
    const a = boxCenter(from)
    const b = boxCenter(to)
    const [left, right] = a.x < b.x ? [a, b] : [b, a]
    // Next to each other, or ancestors (whose row has no one else between them), a straight
    // line; further apart in a row with others between, a bracket below those boxes, so it
    // doesn't look as if they were partners too.
    const straight = Math.abs(from.x - to.x) <= 1 || from.generation < 0
    const d = straight
      ? `M${String(left.x + BOX_WIDTH / 2)},${String(left.y)}H${String(right.x - BOX_WIDTH / 2)}`
      : `M${String(left.x)},${String(left.y + BOX_HEIGHT / 2)}v12H${String(right.x)}v-12`
    return <path d={d} className="fill-none stroke-quiet stroke-2" />
  }

  const parent = byKey.get(connector.parent)
  const child = byKey.get(connector.child)
  if (!parent || !child) return null
  const p = boxCenter(parent)
  const c = boxCenter(child)
  const look = connectorLook(connector.relationship)
  // When a child's links differ, such as birth and adopted, each parent's line meets the child
  // a little to its own side, so both patterns stay visible all the way down.
  const side = mixed.has(connector.child) ? Math.sign(p.x - c.x) * 12 : 0
  const top = p.y + BOX_HEIGHT / 2
  const bottom = c.y - BOX_HEIGHT / 2
  const middle = (top + bottom) / 2
  const end = c.x + side
  return (
    <>
      <path
        data-relationship={connector.relationship}
        d={`M${String(p.x)},${String(top)}V${String(middle)}H${String(end)}V${String(bottom)}`}
        strokeDasharray={DASHES[look.pattern]}
        className="fill-none stroke-quiet stroke-[1.5]"
      />
      {labelled && look.label !== undefined && (
        <text
          x={end + (side < 0 ? -4 : 4)}
          y={(middle + bottom) / 2}
          textAnchor={side < 0 ? 'end' : 'start'}
          dominantBaseline="middle"
          className="fill-quiet text-xs italic"
        >
          {look.label}
        </text>
      )}
    </>
  )
}

function PersonLink({
  personId,
  treeId,
  search,
  people,
}: {
  personId: string
  treeId: string
  search: TreeSearch
  people: ReadonlyMap<string, TreeGraphPerson>
}) {
  return (
    <Link
      to="/trees/$treeId"
      params={{ treeId }}
      search={{ ...search, person: personId }}
      className="text-accent underline underline-offset-4 hover:text-ink"
    >
      {describe(people.get(personId))}
    </Link>
  )
}

/** One person in the outline, with their parents or their families nested inside. */
function OutlineItem({
  node,
  treeId,
  search,
  people,
  note,
}: {
  node: OutlinePerson
  treeId: string
  search: TreeSearch
  people: ReadonlyMap<string, TreeGraphPerson>
  /** How a child is linked to parents other than by birth, such as "adopted by …". */
  note?: string
}) {
  const link = { treeId, search, people }
  const nameOf = (personId: string) => describe(people.get(personId))
  return (
    <li>
      <PersonLink personId={node.personId} {...link} />
      {note ? <span>, {note}</span> : null}
      {node.parents.length > 0 && (
        <ul aria-label="Parents" className="ml-4">
          {node.parents.map((parent) => (
            <OutlineItem key={parent.key} node={parent} {...link} />
          ))}
        </ul>
      )}
      {node.families.length > 0 && (
        <ul aria-label="Partners and children" className="ml-4">
          {node.families.map((family) => (
            <li key={family.key}>
              {family.partner ? (
                <>
                  With <PersonLink personId={family.partner.personId} {...link} />
                </>
              ) : (
                'With no partner recorded'
              )}
              {family.children.length > 0 && (
                <ul aria-label="Children" className="ml-4">
                  {family.children.map(({ person, links }) => (
                    <OutlineItem
                      key={person.key}
                      node={person}
                      {...link}
                      note={links
                        .map(
                          ({ relationship, parentId }) => `${relationship} by ${nameOf(parentId)}`,
                        )
                        .join('; ')}
                    />
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}
