import { useId, useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { HINT } from '../people/form-parts.tsx'
import { Alert, LABEL, PILL } from '../ui.tsx'
import { moved, resized, sizeLimits, type Crop, type PhotoSize } from './crop.ts'
import { usePicture } from './use-picture.ts'

/** How much further the square moves with Shift held. */
const FURTHER = 5

const percent = (part: number, whole: number) => `${String((part / whole) * 100)}%`

/**
 * A photo with a square over it, to move and size by mouse, touch or keyboard (#240). Dragging is
 * never the only way: the buttons and slider do the same. Key it by the photo's file.
 */
export function Cropper({
  photo,
  fileId,
  description,
  crop,
  onChange,
}: {
  photo: PhotoSize
  fileId: string
  /** What the photo is of, for someone who can't see it. */
  description: string
  crop: Crop
  onChange: (crop: Crop) => void
}) {
  const { image, src, failed, onError } = usePicture(fileId, 'preview', true)
  const hintId = useId()
  const sizeId = useId()
  const drag = useRef<{ pointerId: number; x: number; y: number; crop: Crop; scale: number }>(
    undefined,
  )
  const { min, max } = sizeLimits(photo)
  const step = Math.max(1, Math.round(max / 50))

  const move = (across: number, down: number) => {
    onChange(moved(crop, across, down, photo))
  }
  const resize = (size: number) => {
    onChange(resized(crop, size, photo))
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const by = event.shiftKey ? step * FURTHER : step
    const act = {
      ArrowLeft: () => {
        move(-by, 0)
      },
      ArrowRight: () => {
        move(by, 0)
      },
      ArrowUp: () => {
        move(0, -by)
      },
      ArrowDown: () => {
        move(0, by)
      },
      '+': () => {
        resize(crop.size + step * 2)
      },
      // The same key as plus, without Shift.
      '=': () => {
        resize(crop.size + step * 2)
      },
      '-': () => {
        resize(crop.size - step * 2)
      },
    }[event.key]
    if (!act) return
    // Arrows would scroll the page too.
    event.preventDefault()
    act()
  }

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    const frame = event.currentTarget.parentElement
    if (event.button !== 0 || !frame || drag.current) return
    const { width } = frame.getBoundingClientRect()
    if (width === 0) return
    // So that it goes on when the pointer leaves the square. Test browsers don't have it.
    if ('setPointerCapture' in event.currentTarget) {
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    drag.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      crop,
      scale: photo.width / width,
    }
  }
  const onPointerMove = (event: PointerEvent) => {
    const from = drag.current
    if (from?.pointerId !== event.pointerId) return
    const across = Math.round((event.clientX - from.x) * from.scale)
    const down = Math.round((event.clientY - from.y) * from.scale)
    onChange(moved(from.crop, across, down, photo))
  }
  const endDrag = (event: PointerEvent) => {
    if (drag.current?.pointerId === event.pointerId) drag.current = undefined
  }

  const mover = (label: string, sign: ReactNode, across: number, down: number) => (
    <button
      type="button"
      aria-label={label}
      onClick={() => {
        move(across * step * 2, down * step * 2)
      }}
      className={`${PILL} min-w-11 justify-center`}
    >
      <span aria-hidden="true">{sign}</span>
    </button>
  )

  if (failed) return <Alert>This photo couldn&apos;t be shown. Go back and try again.</Alert>
  const shape = photo.width / photo.height
  return (
    <div className="flex flex-col gap-4">
      <p id={hintId} className={HINT}>
        Put the square over their face. Drag it, or use the arrow keys or buttons.
      </p>
      <div
        className="relative overflow-hidden rounded-xl bg-highlight"
        // As large as fits, in the photo's own shape, so that the square's place is a share of it.
        style={{ aspectRatio: String(shape), width: `min(100%, calc(60dvh * ${String(shape)}))` }}
      >
        <img
          ref={image}
          src={src}
          alt={description}
          onError={onError}
          draggable={false}
          className="size-full select-none text-transparent"
        />
        <div
          role="application"
          aria-label="The part to use"
          aria-describedby={hintId}
          tabIndex={0}
          onKeyDown={onKeyDown}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          // Its shadow darkens the rest of the photo, and its border is light in both themes.
          className="absolute aspect-square cursor-move touch-none rounded-lg border-2 border-on-header shadow-[0_0_0_9999px_rgb(0_0_0/0.55)] focus-visible:outline-4 focus-visible:-outline-offset-8 focus-visible:outline-focus"
          style={{
            left: percent(crop.x, photo.width),
            top: percent(crop.y, photo.height),
            width: percent(crop.size, photo.width),
          }}
        />
      </div>
      <div className="flex max-w-2xl flex-wrap items-end gap-x-8 gap-y-4">
        <div className="flex min-w-48 flex-1 flex-col gap-1">
          <label htmlFor={sizeId} className={LABEL}>
            Size
          </label>
          <input
            id={sizeId}
            type="range"
            min={min}
            max={max}
            value={crop.size}
            onChange={(event) => {
              resize(Number(event.target.value))
            }}
            className="min-h-11 w-full cursor-pointer accent-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
          />
        </div>
        <div role="group" aria-label="Move the square" className="flex gap-2">
          {mover('Move left', '←', -1, 0)}
          {mover('Move right', '→', 1, 0)}
          {mover('Move up', '↑', 0, -1)}
          {mover('Move down', '↓', 0, 1)}
        </div>
      </div>
    </div>
  )
}
