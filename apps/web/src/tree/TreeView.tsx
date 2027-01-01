import type { TreeGraph, TreeGraphPerson } from '@dendrogeny/domain'
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router'
import { select } from 'd3-selection'
import 'd3-transition'
import { zoom, zoomIdentity, zoomTransform, type D3ZoomEvent, type ZoomBehavior } from 'd3-zoom'
import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type Ref,
} from 'react'
import { flushSync } from 'react-dom'
import { Loading } from '../brand/Loading.tsx'
import { lifeYears } from '../people/life-years.ts'
import type { TreeSearch } from '../router.tsx'
import {
  BOX_HEIGHT,
  BOX_WIDTH,
  boxCenter,
  boxContents,
  centeredOn,
  familyLines,
  hiddenMarker,
  hiddenMarkerTitle,
  lineKey,
  partnersLine,
  photosWanted,
  motionDuration,
  prefersReducedMotion,
  type BoxLine,
  type ViewTransform,
} from './drawing.ts'
import { nextBox, type Direction } from './keyboard.ts'
import { layoutFamily } from './family-layout.ts'
import {
  FOCUS_KEY,
  indexTree,
  layoutTree,
  type Connector,
  type HiddenChildren,
  type LayoutBox,
  type MissingParentBox,
  type PersonBox,
  type TreeIndex,
  type TreeLayout,
} from './layout.ts'
import { LINK, Status } from '../ui.tsx'
import { outlineOf, type OutlineFamily, type OutlinePerson } from './outline.ts'
import { loadPhotosShown, savePhotosShown, useTreePhotos, type TreePhotos } from './tree-photos.ts'
import { PhotoCorners, PrintedTree, readyToDraw, savePicture, usePhoto } from './TreePicture.tsx'
import {
  generationsShown,
  TREE_VIEWS,
  VIEW_GENERATIONS,
  VIEW_LABELS,
  type TreeViewName,
} from './views.ts'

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
  /** Whole family or the Hourglass (#156). */
  view: TreeViewName
  /** Generations above and below, as the address gives them; each view has its own limits. */
  up: number | undefined
  down: number | undefined
  /** Editors and owners can add a parent from each placeholder (#91). */
  canAddParents?: boolean
}

export default function TreeView({
  treeId,
  graph,
  focusId,
  view: treeView,
  up: askedUp,
  down: askedDown,
  canAddParents = false,
}: TreeViewProps) {
  const search = route.useSearch()
  const navigate = useNavigate()
  const instructions = useId()

  const people = useMemo(() => new Map(graph.people.map((person) => [person.id, person])), [graph])
  const ranges = VIEW_GENERATIONS[treeView]
  const up = generationsShown(ranges.up, askedUp)
  const down = generationsShown(ranges.down, askedDown)
  const layout = useMemo(
    () =>
      (treeView === 'family' ? layoutFamily : layoutTree)(indexOf(graph), focusId, { up, down }),
    [graph, focusId, treeView, up, down],
  )

  const svgRef = useRef<SVGSVGElement>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  const zoomRef = useRef<ZoomBehavior<SVGSVGElement, unknown>>(null)
  const sizeRef = useRef({ width: 0, height: 0 })
  const boxRefs = useRef(new Map<string, SVGGElement>())
  const pictureRef = useRef<SVGSVGElement>(null)
  const viewportRef = useRef<(to: ViewTransform) => void>(null)
  const [optionsOpen, setOptionsOpen] = useState(false)
  const optionsRef = useRef<HTMLButtonElement>(null)
  const optionsId = useId()

  // Main photos (#241): those near the screen load once the view has stopped moving.
  const allPhotos = useTreePhotos()
  const [photosShown, setPhotosShown] = useState(loadPhotosShown)
  const photos = photosShown ? allPhotos : undefined
  const loadNear = useRef<() => void>(undefined)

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
        viewportRef.current?.({ x, y, k })
      })
      .on('end', () => {
        loadNear.current?.()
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

  useEffect(() => {
    const svg = svgRef.current
    if (!layout || !photos || !svg) return
    let moved = new AbortController()
    const load = () => {
      moved.abort()
      moved = new AbortController()
      // Those that couldn't be loaded aren't tried again each time the view moves.
      const near = photosWanted(layout.boxes, zoomTransform(svg), sizeRef.current)
      const wanted = photosOf(near, people).filter((fileId) => photos.get(fileId) === undefined)
      void photos.load(wanted, moved.signal)
    }
    load()
    loadNear.current = load
    return () => {
      moved.abort()
      loadNear.current = undefined
    }
  }, [layout, people, photos])

  // Printing and saving wait for the photos off screen. If the tree changes meanwhile, they wait
  // for those it has by then.
  const [making, setMaking] = useState<'print' | 'image'>()
  const [leftOut, setLeftOut] = useState(0)
  useEffect(() => {
    if (making === undefined || !layout) return
    const wanted = photos ? photosOf(layout.boxes, people) : []
    const make = () => {
      setMaking(undefined)
      setLeftOut(wanted.filter((fileId) => typeof photos?.get(fileId) !== 'string').length)
      if (making === 'print') window.print()
      else if (pictureRef.current) savePicture(pictureRef.current)
    }
    if (wanted.every((fileId) => typeof photos?.get(fileId) === 'string')) {
      make()
      return
    }
    const changed = new AbortController()
    const loadThenMake = async () => {
      await photos?.load(wanted, changed.signal)
      // So that the picture has those that have just loaded.
      if (!changed.signal.aborted) flushSync(() => undefined)
      if (pictureRef.current) await readyToDraw(pictureRef.current)
      if (!changed.signal.aborted) make()
    }
    void loadThenMake()
    return () => {
      changed.abort()
    }
  }, [making, layout, people, photos])

  // The one tab stop in the tree: the center, until the arrow keys move it.
  const [active, setActive] = useState({ focusId, key: FOCUS_KEY })
  const activeKey =
    active.focusId === focusId &&
    layout?.boxes.some((box) => (box.kind === 'person' || canAddParents) && box.key === active.key)
      ? active.key
      : FOCUS_KEY

  if (!layout) return null

  const byKey = new Map(layout.boxes.map((box) => [box.key, box]))
  const nameOf = (personId: string) => people.get(personId)?.name ?? ''
  const focusPerson = people.get(focusId)
  const title = `Family tree centered on ${focusPerson?.name || 'No name recorded'}`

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

  /**
   * Shows a generation more or fewer one way, within the limits, leaving the number out of the
   * address when it's the usual one. Each step starts from the address as it is by then, so
   * quick steps add up. Steps replace the address, so Back leaves the tree rather than undoing
   * each step.
   */
  const stepGenerations = (which: 'up' | 'down', by: 1 | -1) => {
    const range = ranges[which]
    void navigate({
      to: '/trees/$treeId',
      params: { treeId },
      search: (now: TreeSearch) => {
        const count = generationsShown(range, generationsShown(range, now[which]) + by)
        return { ...now, [which]: count === range.usual ? undefined : count }
      },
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

  // The tree takes the height left in the page's column, so the controls, the link and the
  // footer stay on screen; at least 20rem, with the page scrolling on a short window (#164).
  return (
    <div className="flex flex-1 flex-col gap-3">
      {/* Only the Options button sits above the tree; its panel holds the rest (#160). */}
      <div
        className="flex flex-col gap-2"
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || !optionsOpen) return
          event.preventDefault()
          setOptionsOpen(false)
          optionsRef.current?.focus()
        }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <ViewSwitch treeId={treeId} person={search.person} shown={treeView} />
          <ToolButton
            buttonRef={optionsRef}
            expanded={optionsOpen}
            controls={optionsId}
            onClick={() => {
              setOptionsOpen(!optionsOpen)
            }}
          >
            Options
          </ToolButton>
        </div>
        <div
          id={optionsId}
          role="group"
          aria-label="Tree options"
          hidden={!optionsOpen}
          className="flex flex-wrap items-end gap-x-6 gap-y-3 rounded-2xl border border-line bg-surface p-3"
        >
          <Stepper
            direction="above"
            value={up}
            {...ranges.up}
            onStep={(by) => {
              stepGenerations('up', by)
            }}
          />
          <Stepper
            direction="below"
            value={down}
            {...ranges.down}
            onStep={(by) => {
              stepGenerations('down', by)
            }}
          />
          <div className="flex flex-wrap gap-2">
            <ToolButton
              onClick={() => {
                setMaking('print')
              }}
            >
              Print
            </ToolButton>
            <ToolButton
              onClick={() => {
                setMaking('image')
              }}
            >
              Save as image
            </ToolButton>
          </div>
          <label className="flex min-h-11 items-center gap-2 text-sm font-semibold text-ink">
            <input
              type="checkbox"
              checked={photosShown}
              onChange={(event) => {
                setPhotosShown(event.target.checked)
                savePhotosShown(event.target.checked)
                setLeftOut(0)
              }}
              className="size-5 accent-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
            />
            Show photos
          </label>
          {making !== undefined && <Loading>Getting the photos ready…</Loading>}
          {making === undefined && leftOut > 0 && (
            <Status>
              {leftOut === 1
                ? "1 photo couldn't be loaded, so it was left out."
                : `${String(leftOut)} photos couldn't be loaded, so they were left out.`}
            </Status>
          )}
        </div>
      </div>

      <div
        ref={frameRef}
        className="relative min-h-80 flex-1 overflow-hidden rounded-2xl border border-line bg-page"
      >
        <svg
          ref={svgRef}
          role="group"
          aria-label={title}
          aria-describedby={instructions}
          className="absolute inset-0 block h-full w-full cursor-grab touch-none select-none active:cursor-grabbing"
        >
          <PhotoCorners id={CORNERS} />
          <Viewport moveRef={viewportRef}>
            <g aria-hidden="true">
              {layout.connectors.map((connector) => (
                <Line
                  key={lineKey(connector)}
                  connector={connector}
                  byKey={byKey}
                  nameOf={nameOf}
                />
              ))}
            </g>
            {layout.hidden.map((marker) => (
              <HiddenChildrenMarker
                key={`h:${marker.familyId}:${marker.parents.join('+')}`}
                marker={marker}
                byKey={byKey}
                nameOf={nameOf}
              />
            ))}
            {layout.boxes.map((box) =>
              box.kind === 'person' ? (
                <PersonBoxView
                  key={`${box.key}:${box.personId}`}
                  box={box}
                  person={people.get(box.personId)}
                  photos={photos}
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
          </Viewport>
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

      <PrintedTree
        layout={layout}
        people={people}
        photos={photos}
        title={`${title} (${VIEW_LABELS[treeView]})`}
        pictureRef={pictureRef}
      />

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

/**
 * Whole family or the Hourglass (#156): links, so each view has its own address and Back
 * returns to the one before. Switching keeps the person in the center and starts the new view
 * at its usual generations, since the two have different limits.
 */
function ViewSwitch({
  treeId,
  person,
  shown,
}: {
  treeId: string
  person: string | undefined
  shown: TreeViewName
}) {
  return (
    <div
      role="group"
      aria-label="Tree view"
      className="flex rounded-full border border-quiet bg-surface p-0.5 shadow-sm"
    >
      {TREE_VIEWS.map((name) => (
        <Link
          key={name}
          to="/trees/$treeId"
          params={{ treeId }}
          search={{ person, view: name === 'hourglass' ? 'hourglass' : undefined }}
          // The router's own idea of the current link would count Whole family's address as
          // part of the Hourglass's, so it only applies to an exact match.
          activeOptions={{ exact: true }}
          aria-current={name === shown ? 'page' : undefined}
          className="inline-flex min-h-10 items-center rounded-full px-3 text-sm font-semibold text-ink hover:bg-highlight focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus aria-[current=page]:bg-accent aria-[current=page]:text-on-accent"
        >
          {VIEW_LABELS[name]}
        </Link>
      ))}
    </div>
  )
}

function ToolButton({
  label,
  onClick,
  off = false,
  expanded,
  controls,
  buttonRef,
  children,
}: {
  /** The button's name when its text is a symbol or a short word. */
  label?: string
  onClick: () => void
  /**
   * Turned off with `aria-disabled`, not `disabled`, so a button that reaches its limit while
   * it has focus keeps it.
   */
  off?: boolean
  /** For a button that shows and hides a panel. */
  expanded?: boolean
  controls?: string
  buttonRef?: Ref<HTMLButtonElement>
  children: string
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      aria-label={label}
      aria-disabled={off}
      aria-expanded={expanded}
      aria-controls={controls}
      onClick={() => {
        if (!off) onClick()
      }}
      className="min-h-11 min-w-11 rounded-full border border-quiet bg-surface px-3 py-2 text-sm font-semibold text-ink shadow-sm hover:bg-highlight focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-surface"
    >
      {children}
    </button>
  )
}

/**
 * Generations one way (#160): Fewer, the number, and More. The number is announced when it
 * changes, with what it counts, since on its own it would read as just "4".
 */
function Stepper({
  direction,
  value,
  min,
  max,
  onStep,
}: {
  direction: 'above' | 'below'
  value: number
  min: number
  max: number
  onStep: (by: 1 | -1) => void
}) {
  const labelId = useId()
  return (
    <div role="group" aria-labelledby={labelId} className="flex flex-col gap-1">
      <span id={labelId} className="text-sm font-semibold text-ink">
        {direction === 'above' ? 'Generations above' : 'Generations below'}
      </span>
      <div className="flex items-center gap-2">
        <ToolButton
          label={`Fewer generations ${direction}`}
          off={value <= min}
          onClick={() => {
            onStep(-1)
          }}
        >
          Fewer
        </ToolButton>
        <output aria-live="polite" className="min-w-8 text-center text-lg font-semibold text-ink">
          {value}
          <span className="sr-only">
            {' '}
            {value === 1 ? 'generation' : 'generations'} {direction}
          </span>
        </output>
        <ToolButton
          label={`More generations ${direction}`}
          off={value >= max}
          onClick={() => {
            onStep(1)
          }}
        >
          More
        </ToolButton>
      </div>
    </div>
  )
}

/**
 * What moves as the tree is dragged and zoomed. It keeps its own place, so that each step of a
 * drag moves it without drawing every box again, which a large tree is too slow for (#241).
 */
function Viewport({
  moveRef,
  children,
}: {
  moveRef: Ref<(to: ViewTransform) => void>
  children: ReactNode
}) {
  const [view, setView] = useState<ViewTransform>({ x: 0, y: 0, k: 1 })
  useImperativeHandle(moveRef, () => setView, [])
  return (
    <g
      data-viewport=""
      transform={`translate(${String(view.x)},${String(view.y)}) scale(${String(view.k)})`}
    >
      {children}
    </g>
  )
}

const CORNERS = 'photo-corners'

/** The files of the main photos of the people in some boxes, each once. */
function photosOf(
  boxes: readonly LayoutBox[],
  people: ReadonlyMap<string, TreeGraphPerson>,
): string[] {
  const files = boxes.flatMap((box) =>
    box.kind === 'person' ? (people.get(box.personId)?.mainPhoto ?? []) : [],
  )
  return [...new Set(files)]
}

function PersonBoxView({
  box,
  person,
  photos,
  current,
  tabStop,
  boxRef,
  onFocus,
  onKeyDown,
  onClick,
}: {
  box: PersonBox
  person: TreeGraphPerson | undefined
  /** Undefined when photos are turned off. */
  photos: TreePhotos | undefined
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
  const photo = usePhoto(photos, person)
  // While it loads, its place is kept, so that the words don't move when it arrives.
  const { text, lines, ...contents } = boxContents(
    { x, y },
    person?.name ?? '',
    person && lifeYears(person),
    photo !== null,
  )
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
      {contents.photo &&
        (photo ? (
          <image
            {...contents.photo}
            data-photo=""
            href={photo}
            preserveAspectRatio="xMidYMid slice"
            clipPath={`url(#${CORNERS})`}
          />
        ) : (
          <rect {...contents.photo} data-photo="" rx={8} className="fill-highlight" />
        ))}
      <text textAnchor={text.anchor}>
        {lines.map((line, position) => (
          // The spaces keep the words apart in the box's text, as its name reads them.
          <Fragment key={position}>
            {position > 0 && ' '}
            <tspan x={text.x} y={line.baseline} className={LINE_CLASSES[line.kind]}>
              {line.text}
            </tspan>
          </Fragment>
        ))}
      </text>
      <title>{label}</title>
    </g>
  )
}

const LINE_CLASSES: Record<BoxLine['kind'], string> = {
  name: 'fill-ink text-sm font-semibold',
  'no-name': 'fill-quiet text-sm italic',
  years: 'fill-quiet text-xs',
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

/** Partners are joined; each family's line drops to a bar its children hang from (#154). */
function Line({
  connector,
  byKey,
  nameOf,
}: {
  connector: Connector
  byKey: ReadonlyMap<string, LayoutBox>
  nameOf: (personId: string) => string
}) {
  if (connector.kind === 'partners') {
    const d = partnersLine(connector, byKey)
    return d === undefined ? null : <path d={d} className="fill-none stroke-quiet stroke-2" />
  }
  const lines = familyLines(connector, byKey, nameOf)
  if (!lines) return null
  return (
    <>
      <path d={lines.drop} className="fill-none stroke-quiet stroke-[1.5]" />
      {lines.children.map((child) => (
        <Fragment key={child.key}>
          <path
            data-relationship={child.relationship}
            d={child.d}
            strokeDasharray={child.dashes}
            className="fill-none stroke-quiet stroke-[1.5]"
          />
          {child.label && (
            <text
              x={child.label.x}
              y={child.label.y}
              dominantBaseline="middle"
              className="fill-quiet text-xs italic"
            >
              {child.label.text}
            </text>
          )}
        </Fragment>
      ))}
    </>
  )
}

/**
 * Children left out of Whole family (#158): a tag saying how many, below their parents. Only a
 * picture: the outline says the same, and tapping a parent shows them. Its tooltip says so.
 */
function HiddenChildrenMarker({
  marker,
  byKey,
  nameOf,
}: {
  marker: HiddenChildren
  byKey: ReadonlyMap<string, LayoutBox>
  nameOf: (personId: string) => string
}) {
  const drawn = hiddenMarker(marker, byKey)
  if (!drawn) return null
  const names = marker.parents.flatMap((key) => {
    const parent = byKey.get(key)
    return parent?.kind === 'person' ? [nameOf(parent.personId)] : []
  })
  const { tag } = drawn
  return (
    <g data-hidden-children="" aria-hidden="true">
      <title>{hiddenMarkerTitle(marker.count, names)}</title>
      <path d={drawn.drop} className="fill-none stroke-quiet stroke-[1.5]" />
      <rect {...tag} rx={tag.height / 2} strokeDasharray="4 3" className="fill-page stroke-quiet" />
      <text
        x={tag.x + tag.width / 2}
        y={tag.y + tag.height / 2}
        textAnchor="middle"
        dominantBaseline="middle"
        className="fill-quiet text-xs italic"
      >
        {drawn.text}
      </text>
    </g>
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
      {node.siblings.length > 0 && (
        <ul aria-label="Brothers and sisters" className="ml-4">
          {node.siblings.map((sibling) => (
            <OutlineItem key={sibling.key} node={sibling} {...link} />
          ))}
        </ul>
      )}
      <OutlineFamilies label="Partners and children" families={node.families} {...link} />
      <OutlineFamilies
        label="Other partners and children"
        families={node.otherFamilies}
        {...link}
      />
    </li>
  )
}

function OutlineFamilies({
  label,
  families,
  treeId,
  search,
  people,
}: {
  label: string
  families: OutlineFamily[]
  treeId: string
  search: TreeSearch
  people: ReadonlyMap<string, TreeGraphPerson>
}) {
  if (families.length === 0) return null
  const link = { treeId, search, people }
  const nameOf = (personId: string) => describe(people.get(personId))
  return (
    <ul aria-label={label} className="ml-4">
      {families.map((family) => (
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
                    .map(({ relationship, parentId }) => `${relationship} by ${nameOf(parentId)}`)
                    .join('; ')}
                />
              ))}
            </ul>
          )}
          {family.hidden !== undefined && (
            <p className="ml-4">
              {family.hidden === 1 ? '1 child' : `${String(family.hidden)} children`} not shown here
            </p>
          )}
        </li>
      ))}
    </ul>
  )
}
