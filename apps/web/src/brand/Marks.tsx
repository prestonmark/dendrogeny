import { ACORN, ACORN_SMALL, OAK, OAK_SMALL } from './shapes.ts'

/** Below this size the detailed shapes blur, so the simpler cut is drawn instead. */
const DETAILED_FROM = 60

function Mark({
  detailed,
  small,
  size,
  className,
}: {
  detailed: readonly string[]
  small: readonly string[]
  size: number
  className: string | undefined
}) {
  const shape = size < DETAILED_FROM ? small : detailed
  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      fill="currentColor"
      fillRule="evenodd"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      {shape.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  )
}

/** The logo: an oak, in the colour of the text around it. Decoration, so hidden. */
export function OakMark({ size, className }: { size: number; className?: string }) {
  return <Mark detailed={OAK} small={OAK_SMALL} size={size} className={className} />
}

/** The acorn, beside links that add someone or start a tree. Decoration, so hidden. */
export function AcornMark({ size, className }: { size: number; className?: string }) {
  return <Mark detailed={ACORN} small={ACORN_SMALL} size={size} className={className} />
}
