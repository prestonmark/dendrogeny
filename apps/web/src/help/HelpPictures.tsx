import type { ReactNode } from 'react'
import { Shape } from '../brand/Pictures.tsx'
import { ACORN_SMALL } from '../brand/shapes.ts'

// Drawings of the app's own screens for the help page (#181), in the illustrations' style:
// grey bars where words would be, so no names or dates ever appear, and theme colours, so
// they follow dark mode. They carry meaning, so each is a picture with a short description.
// Keep them true when the screens they show change.

const BOX = 'fill-surface stroke-line'
const BOX_CHOSEN = 'fill-highlight stroke-accent'
const WORDS = 'fill-quiet opacity-55'
const QUIET_WORDS = 'fill-quiet opacity-35'
const LINK_WORDS = 'fill-accent'

function HelpPicture({
  label,
  width,
  height,
  children,
}: {
  label: string
  width: number
  height: number
  children: ReactNode
}) {
  return (
    <svg
      viewBox={`0 0 ${String(width)} ${String(height)}`}
      role="img"
      aria-label={label}
      fillRule="evenodd"
      className="block h-auto w-full max-w-md rounded-xl border border-line"
    >
      {children}
    </svg>
  )
}

/** A grey bar standing for a word or name. */
function Bar({
  x,
  y,
  width,
  className = WORDS,
}: {
  x: number
  y: number
  width: number
  className?: string
}) {
  return <rect x={x} y={y} width={width} height="6" rx="3" className={className} />
}

/** "Reading the tree": tapping a box centers the tree on them, and the "N more" tag. */
export function TapToCenterPicture() {
  return (
    <HelpPicture
      label="Tapping a box centers the tree on that person. A dashed tag says how many more aren't shown."
      width={420}
      height={250}
    >
      <path
        d="M120 52V70H300V52M210 70V108M210 142V160H120V178M210 160H300V178M120 212V218"
        className="fill-none stroke-quiet"
        strokeWidth="2"
      />
      <rect x="70" y="18" width="100" height="34" rx="8" className={BOX} strokeWidth="2" />
      <Bar x={84} y={32} width={60} />
      <rect x="250" y="18" width="100" height="34" rx="8" className={BOX} strokeWidth="2" />
      <Bar x={264} y={32} width={64} />
      <rect
        x="160"
        y="108"
        width="100"
        height="34"
        rx="8"
        className={BOX_CHOSEN}
        strokeWidth="2.5"
      />
      <Bar x={174} y={122} width={70} className="fill-accent" />
      <rect x="70" y="178" width="100" height="34" rx="8" className={BOX} strokeWidth="2" />
      <Bar x={84} y={192} width={54} />
      <rect
        x="250"
        y="178"
        width="100"
        height="34"
        rx="8"
        className="fill-surface stroke-accent"
        strokeWidth="2"
      />
      <Bar x={264} y={192} width={62} />
      <circle cx="318" cy="200" r="22" className="fill-accent opacity-20" />
      <circle cx="318" cy="200" r="9" className="fill-accent opacity-55" />
      <g data-more-tag="">
        <rect
          x="88"
          y="218"
          width="64"
          height="22"
          rx="11"
          strokeDasharray="4 3"
          className="fill-page stroke-quiet"
          strokeWidth="1.5"
        />
        <text
          x="120"
          y="233.5"
          textAnchor="middle"
          className="fill-quiet text-[13px] font-semibold"
        >
          2 more
        </text>
      </g>
    </HelpPicture>
  )
}

/** A rounded button with a word in it, as the Options panel draws Fewer and More. */
function Pill({
  x,
  y,
  width,
  word,
  chosen = false,
}: {
  x: number
  y: number
  width: number
  word: string
  chosen?: boolean
}) {
  return (
    <>
      <rect
        x={x}
        y={y}
        width={width}
        height="30"
        rx="15"
        className={chosen ? BOX_CHOSEN : BOX}
        strokeWidth={chosen ? 2.5 : 2}
      />
      <text
        x={x + width / 2}
        y={y + 20}
        textAnchor="middle"
        className={`text-[14px] font-semibold ${chosen ? 'fill-accent' : 'fill-quiet'}`}
      >
        {word}
      </text>
    </>
  )
}

/** "Printing and saving": the Options panel, with the generation steppers and Print. */
export function OptionsPicture() {
  return (
    <HelpPicture
      label="The Options panel: More and Fewer for the generations above and below, then Print, Save as image and Show photos."
      width={420}
      height={240}
    >
      <rect x="60" y="24" width="300" height="192" rx="14" className={BOX} strokeWidth="2" />
      <Bar x={84} y={48} width={90} />
      <Bar x={84} y={92} width={110} className={QUIET_WORDS} />
      <Pill x={212} y={80} width={64} word="Fewer" />
      <Pill x={284} y={80} width={56} word="More" chosen />
      <Bar x={84} y={146} width={110} className={QUIET_WORDS} />
      <Pill x={212} y={134} width={64} word="Fewer" />
      <Pill x={284} y={134} width={56} word="More" />
      <rect x="84" y="184" width="88" height="20" rx="10" className={BOX} strokeWidth="2" />
      <rect x="180" y="184" width="88" height="20" rx="10" className={BOX} strokeWidth="2" />
      <rect x="280" y="188" width="12" height="12" rx="3" className="fill-accent" />
      <Bar x={298} y={194} width={40} />
    </HelpPicture>
  )
}

/** An add link: the small acorn, then the link's words. */
function AddLink({ x, y, width }: { x: number; y: number; width: number }) {
  return (
    <>
      <Shape shape={ACORN_SMALL} x={x} y={y - 5} size={16} className="fill-accent" />
      <Bar x={x + 24} y={y} width={width} className={LINK_WORDS} />
    </>
  )
}

/** "Adding relatives": a person's Family section, with an acorn beside each add link. */
export function AddRelativesPicture() {
  return (
    <HelpPicture
      label="A person's Family section, with an acorn beside each add link: Add a parent, Add a partner, Add a child, and Add a brother or sister."
      width={420}
      height={256}
    >
      <rect x="60" y="16" width="300" height="224" rx="14" className={BOX} strokeWidth="2" />
      <rect x="84" y="36" width="64" height="8" rx="4" className={WORDS} />
      <Bar x={84} y={60} width={52} className={QUIET_WORDS} />
      <AddLink x={84} y={78} width={90} />
      <Bar x={84} y={102} width={120} className={QUIET_WORDS} />
      <Bar x={84} y={118} width={124} />
      <path d="M92 130V172" className="fill-none stroke-line" strokeWidth="2" />
      <Bar x={104} y={138} width={96} />
      <AddLink x={104} y={160} width={150} />
      <AddLink x={84} y={186} width={100} />
      <Bar x={84} y={206} width={58} className={QUIET_WORDS} />
      <AddLink x={84} y={224} width={140} />
    </HelpPicture>
  )
}
