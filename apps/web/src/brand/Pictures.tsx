import type { ReactNode } from 'react'
import { ACORN, LONG_WAIT, OAK } from './shapes.ts'

// The illustrations (#181): style A, "Grove", flat shapes in layered greens, built from the
// logo's oak, acorn and sprout. Each colour is a theme class, so dark mode changes it, and
// each picture is decoration, hidden from screen readers, that shrinks to fit a phone.

/** The sprout sits in this part of the long-wait loader's 64-unit grid. */
const SPROUT_BOX = '24 44 16 17'

/** One of the logo's shapes, placed in a picture: `size` wide, in a theme colour. */
export function Shape({
  shape,
  x,
  y,
  size,
  height = size,
  viewBox = '0 0 64 64',
  rotate,
  className,
}: {
  shape: readonly string[]
  x: number
  y: number
  size: number
  height?: number
  viewBox?: string
  /** Degrees, turned about the shape's middle. */
  rotate?: number
  className: string
}) {
  const drawing = (
    <svg x={x} y={y} width={size} height={height} viewBox={viewBox} className={className}>
      {shape.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  )
  if (rotate === undefined) return drawing
  return (
    <g transform={`rotate(${String(rotate)} ${String(x + size / 2)} ${String(y + height / 2)})`}>
      {drawing}
    </g>
  )
}

function Sprout({
  x,
  y,
  size,
  className,
}: {
  x: number
  y: number
  size: number
  className: string
}) {
  return (
    <Shape
      shape={LONG_WAIT.sprout}
      x={x}
      y={y}
      size={(size * 16) / 17}
      height={size}
      viewBox={SPROUT_BOX}
      className={className}
    />
  )
}

function Picture({
  name,
  width,
  height,
  className,
  children,
}: {
  name: string
  width: number
  height: number
  className: string
  children: ReactNode
}) {
  return (
    <svg
      viewBox={`0 0 ${String(width)} ${String(height)}`}
      aria-hidden="true"
      focusable="false"
      data-picture={name}
      fillRule="evenodd"
      className={`block h-auto w-full ${className}`}
    >
      {children}
    </svg>
  )
}

/** The sign-in page: oaks of different sizes on a hill, with acorns and a sprout. */
export function WelcomePicture() {
  return (
    <Picture name="welcome" width={640} height={280} className="max-w-md">
      <circle cx="118" cy="74" r="28" className="fill-highlight" />
      <path
        d="M0 214C140 158 300 176 384 194C472 212 560 166 640 178V280H0Z"
        className="fill-highlight"
      />
      <path d="M0 246C160 222 360 230 640 236V280H0Z" className="fill-art-pale" />
      <Shape shape={OAK} x={166} y={121} size={112} className="fill-art-mid" />
      <Shape shape={OAK} x={478} y={151.25} size={84} className="fill-art-mid" />
      <Shape shape={OAK} x={284} y={71} size={176} className="fill-accent" />
      <Shape shape={ACORN} x={282} y={223.125} size={24} rotate={-14} className="fill-accent" />
      <Shape shape={ACORN} x={453} y={226.84} size={18} rotate={10} className="fill-accent" />
      <Sprout x={137.76} y={214.31} size={26} className="fill-accent" />
    </Picture>
  )
}

/** Your trees, when you're in none: an acorn waiting to be planted, and a sprout. */
export function NoTreesPicture() {
  return (
    <Picture name="no-trees" width={320} height={110} className="max-w-64">
      {/* The board draws this on a 320 by 200 ground; only its lower part has anything in it. */}
      <g transform="translate(0 -90)">
        <ellipse cx="160" cy="176" rx="118" ry="20" className="fill-highlight" />
        <Shape shape={ACORN} x={111} y={105.28} size={70} rotate={-8} className="fill-accent" />
        <Sprout x={190} y={140.4} size={34} className="fill-art-mid" />
      </g>
    </Picture>
  )
}

/** An empty tree: a sprout where a tree will grow, in front of a faint oak. */
export function EmptyTreePicture() {
  return (
    <Picture name="empty-tree" width={320} height={200} className="max-w-64">
      <ellipse cx="160" cy="178" rx="118" ry="18" className="fill-highlight" />
      <Shape shape={OAK} x={85} y={35.375} size={150} className="fill-art-faint" />
      <Sprout x={138.35} y={132.54} size={46} className="fill-accent" />
    </Picture>
  )
}

/** Page not found: a signpost with blank signs beside a faint oak. */
export function NotFoundPicture() {
  return (
    <Picture name="not-found" width={320} height={200} className="max-w-64">
      <ellipse cx="160" cy="180" rx="118" ry="16" className="fill-highlight" />
      <Shape shape={OAK} x={213} y={104.875} size={78} className="fill-art-faint" />
      <rect x="134" y="62" width="9" height="116" rx="2" className="fill-accent" />
      <path data-sign="" d="M78 66H150L166 80L150 94H78Z" className="fill-art-mid" />
      <path data-sign="" d="M200 102H128L112 116L128 130H200Z" className="fill-art-mid" />
      <Shape shape={ACORN} x={76} y={158.94} size={20} rotate={-30} className="fill-accent" />
    </Picture>
  )
}
