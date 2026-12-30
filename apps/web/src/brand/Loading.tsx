import type { ReactNode } from 'react'
import { ACORN, LONG_WAIT } from './shapes.ts'

// The loaders (#178). Their animations are in index.css, as the Content Security Policy
// blocks style elements in the page, and they stand still when the device asks for less motion.

const paths = (shape: readonly string[]) => shape.map((d) => <path key={d} d={d} />)

/** The words, read out when they appear, beside a picture that is only decoration. */
function Wait({ picture, children }: { picture: ReactNode; children: ReactNode }) {
  return (
    <p role="status" className="flex items-center gap-3 text-quiet">
      {picture}
      {children}
    </p>
  )
}

/** An ordinary wait, such as loading a page: the acorn rocks. */
export function Loading({ children }: { children: ReactNode }) {
  return (
    <Wait
      picture={
        <svg
          viewBox="0 0 64 64"
          width={32}
          height={32}
          fill="currentColor"
          fillRule="evenodd"
          aria-hidden="true"
          focusable="false"
          data-wait="short"
          className="shrink-0 text-accent"
        >
          <g transform="translate(8 8) scale(.75)">
            {ACORN.map((d) => (
              <path key={d} className="dg-rock" d={d} />
            ))}
          </g>
        </svg>
      }
    >
      {children}
    </Wait>
  )
}

/**
 * A big job that can take a minute or two, such as an import: an acorn sprouts, grows into
 * an oak, and drops an acorn of its own, every six seconds.
 */
export function LongWait({ children }: { children: ReactNode }) {
  return (
    <Wait
      picture={
        <svg
          viewBox="-16 -4 96 68"
          width={72}
          height={51}
          fill="currentColor"
          fillRule="evenodd"
          aria-hidden="true"
          focusable="false"
          data-wait="long"
          className="shrink-0 text-accent"
        >
          <g className="dg-oak">
            <g className="dg-oakgrow">{paths(LONG_WAIT.oak)}</g>
          </g>
          <g className="dg-sprout">{paths(LONG_WAIT.sprout)}</g>
          <g className="dg-acorn">
            <g className="dg-acornsize">{paths(LONG_WAIT.acorn)}</g>
          </g>
        </svg>
      }
    >
      {children}
    </Wait>
  )
}
